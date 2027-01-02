import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit
import VisioCore

// Capte le micro et le son du Mac (tout ce qui sort des haut-parleurs, quelle que soit
// l'application) avec ScreenCaptureKit, les écrit en fichiers autonomes de 30 s par piste, et les
// range dans la file d'envoi, qui les transmet à l'OS dès qu'il répond. L'image de l'écran n'est
// jamais lue ni gardée.
final class Enregistreur: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let envois: FileEnvoi
    private let file = DispatchQueue(label: "os.simatis.visio.audio")
    private var flux: SCStream?
    private var sessionId: String?
    private var plan = PlanMorceaux(dureeMs: 30_000)
    private var fichiers: [Piste: FichierMorceau] = [:]
    private var minuteur: DispatchSourceTimer?
    // Lu et écrit sur `file` seulement.
    private var enPause = false
    // Rangements dans la file, enchaînés pour garder l'ordre ; lu et écrit sur `file` seulement.
    private var rangement: Task<Void, Never>?
    private let eveil = ResteEveille()
    let jauge = JaugeNiveau()
    private let dossier = FileManager.default.temporaryDirectory.appendingPathComponent("visio-mac", isDirectory: true)
    var surErreur: (@Sendable (String) -> Void)?
    // Les buffers du micro, pour l'arrêt à la voix.
    var surMicro: (@Sendable (AVAudioPCMBuffer) -> Void)?

    init(envois: FileEnvoi) {
        self.envois = envois
    }

    // Un fichier AAC en cours d'écriture pour une piste.
    private final class FichierMorceau {
        let url: URL
        var fichier: AVAudioFile?
        var ecrit = false
        init(url: URL) { self.url = url }
    }

    func demarrer(rendezVousId: String?) async throws {
        try FileManager.default.createDirectory(at: dossier, withIntermediateDirectories: true)
        guard await AVCaptureDevice.requestAccess(for: .audio) else {
            throw OsErreur(statut: 0, message: "Accès au micro refusé (Réglages Système > Confidentialité).")
        }
        let contenu: SCShareableContent
        do {
            contenu = try await SCShareableContent.current
        } catch {
            throw OsErreur(statut: 0, message: "Autorisation « Enregistrement de l'écran et du son du système » refusée ou périmée : quittez l'appli, relancez-la (voir docs/EXPLOITATION.md si le problème persiste).")
        }
        guard let ecran = contenu.displays.first else {
            throw OsErreur(statut: 0, message: "Aucun écran trouvé pour capter le son.")
        }
        // Aucun appel à l'OS ici : l'enregistrement démarre même s'il ne répond pas.
        let id = try await envois.nouvelEnregistrement(rendezVousId: rendezVousId)
        sessionId = id
        plan = PlanMorceaux(dureeMs: 30_000)
        fichiers = [:]
        file.sync { enPause = false }
        jauge.demarrer()

        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.captureMicrophone = true
        config.sampleRate = 48_000
        config.channelCount = 2
        // L'image est exigée par ScreenCaptureKit mais jetée : on la réduit au minimum.
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        let filtre = SCContentFilter(display: ecran, excludingWindows: [])
        let s = SCStream(filter: filtre, configuration: config, delegate: self)
        try s.addStreamOutput(self, type: .audio, sampleHandlerQueue: file)
        try s.addStreamOutput(self, type: .microphone, sampleHandlerQueue: file)
        try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: file)
        try await s.startCapture()
        flux = s
        eveil.activer()

        let t = DispatchSource.makeTimerSource(queue: file)
        t.schedule(deadline: .now() + 30, repeating: 30)
        t.setEventHandler { [weak self] in self?.faireTourner() }
        t.resume()
        minuteur = t
    }

    // La capture reste ouverte, ce qu'elle reçoit n'est pas gardé. Ce qui a été dit avant part tout de suite.
    func pause() {
        file.async {
            self.faireTourner()
            self.enPause = true
        }
    }

    func reprendre() {
        file.async {
            self.enPause = false
            // Le silence de la pause n'est pas celui du micro.
            self.jauge.demarrer()
        }
    }

    func sessionOuverte() async -> String? {
        guard let id = sessionId else { return nil }
        return await envois.sessionOuverte(id)
    }

    /// `microLibre` est appelé dès la fin de la capture, avant l'envoi, qui peut durer.
    func arreter(microLibre: @MainActor () -> Void) async {
        minuteur?.cancel()
        minuteur = nil
        try? await flux?.stopCapture()
        flux = nil
        await microLibre()
        // Le dernier morceau est coupé sur la file audio, après les derniers buffers reçus, et
        // rangé avant que l'enregistrement soit noté terminé.
        let dernierRangement = await withCheckedContinuation { (suite: CheckedContinuation<Task<Void, Never>?, Never>) in
            file.async {
                self.faireTourner()
                suite.resume(returning: self.rangement)
            }
        }
        await dernierRangement?.value
        if let id = sessionId {
            do { try await envois.terminer(id) } catch {
                surErreur?("Fin de l'enregistrement non notée : \(error.localizedDescription)")
            }
        }
        sessionId = nil
        // Le Mac reste éveillé le temps d'un dernier envoi ; ce qui n'est pas parti reste sur ce Mac
        // et partira plus tard, sans perte.
        let envoye = await envoyerAvant(secondes: 60)
        if !envoye {
            surErreur?("L'enregistrement est gardé sur ce Mac : il partira vers l'OS dès qu'il répondra.")
        }
        eveil.relacher()
    }

    // Essaie de vider la file pendant au plus `secondes`.
    private func envoyerAvant(secondes: Int) async -> Bool {
        let limite = Date().addingTimeInterval(TimeInterval(secondes))
        while Date() < limite {
            if await envois.vider() { return true }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
        return false
    }

    // Ferme les fichiers en cours et les range dans la file ; de nouveaux s'ouvrent au prochain son reçu.
    private func faireTourner() {
        guard let id = sessionId else { return }
        var lots: [(URL, Piste, Int, Int)] = []
        for (piste, morceau) in fichiers {
            morceau.fichier = nil
            fichiers[piste] = nil
            guard morceau.ecrit else {
                try? FileManager.default.removeItem(at: morceau.url)
                continue
            }
            let rang = plan.prochainRang(piste)
            let debutMs = plan.debutMs(rang: rang)
            lots.append((morceau.url, piste, rang, debutMs))
        }
        guard !lots.isEmpty else { return }
        let precedent = rangement, envois = self.envois, erreur = surErreur
        rangement = Task {
            await precedent?.value
            for (url, piste, rang, debutMs) in lots {
                do {
                    try await envois.ajouter(id, fichier: url, piste: piste, rang: rang, debutMs: debutMs)
                } catch {
                    erreur?("Un morceau n'a pas pu être rangé : \(error.localizedDescription)")
                }
            }
            Task { await envois.vider() }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer tampon: CMSampleBuffer, of type: SCStreamOutputType) {
        let piste: Piste
        switch type {
        case .audio: piste = .autres
        case .microphone: piste = .moi
        default: return
        }
        guard tampon.isValid, let pcm = Self.versPCM(tampon) else { return }
        if piste == .moi { surMicro?(pcm) }
        guard !enPause else { return }
        jauge.noter(pcm, piste: piste)
        let morceau: FichierMorceau
        if let existant = fichiers[piste] {
            morceau = existant
        } else {
            morceau = FichierMorceau(url: dossier.appendingPathComponent("\(UUID().uuidString)-\(piste.rawValue).m4a"))
            fichiers[piste] = morceau
        }
        do {
            if morceau.fichier == nil {
                morceau.fichier = try ouvrirFichierAAC(url: morceau.url, format: pcm.format)
            }
            try morceau.fichier?.write(from: pcm)
            morceau.ecrit = true
        } catch {
            surErreur?("Écriture du son impossible : \(error.localizedDescription)")
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        surErreur?("La capture s'est arrêtée : \(error.localizedDescription)")
    }

    private static func versPCM(_ tampon: CMSampleBuffer) -> AVAudioPCMBuffer? {
        guard let description = tampon.formatDescription else { return nil }
        let format = AVAudioFormat(cmAudioFormatDescription: description)
        let images = AVAudioFrameCount(CMSampleBufferGetNumSamples(tampon))
        guard images > 0, let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: images) else { return nil }
        pcm.frameLength = images
        let code = CMSampleBufferCopyPCMDataIntoAudioBufferList(
            tampon, at: 0, frameCount: Int32(images), into: pcm.mutableAudioBufferList)
        return code == noErr ? pcm : nil
    }
}
