import AutisMobileCore
import AVFoundation
import Speech
import SwiftUI
import UIKit
import Foundation

@MainActor
final class ModeleMobile: NSObject, ObservableObject, AVAudioRecorderDelegate {
    enum Etat { case repos, preparation, dictee, finalisation, noteVocale }
    @Published private(set) var etat = Etat.repos
    @Published var texte = "" { didSet { programmerSauvegarde() } }
    @Published private(set) var notes: [NoteMobile] = []
    @Published var message: String?
    @Published private(set) var debut: Date?
    private var bibliotheque: BibliothequeMobile?
    private var moteur: AVAudioEngine?
    private var reco: SFSpeechRecognizer?
    private var requete: SFSpeechAudioBufferRecognitionRequest?
    private var reconnaissance: SFSpeechRecognitionTask?
    private var enregistreur: AVAudioRecorder?
    private var audioTemporaire: URL?
    private var session: UUID?
    private var preparation: Task<Void, Never>?
    private var limite: Task<Void, Never>?
    private var sauvegarde: Task<Void, Never>?
    private var avantDictee = ""
    private var veilleAvantCapture: Bool?

    override init() {
        super.init()
        do {
            let base = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            let b = try BibliothequeMobile(dossier: base.appendingPathComponent("Autis"))
            // Les notes restent protégées par le verrouillage de l'iPhone.
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: b.dossier.path)
            bibliotheque = b
            texte = try b.brouillon()
            notes = try b.charger()
            let attente = b.dossier.appendingPathComponent("session-en-attente.m4a")
            if FileManager.default.fileExists(atPath: attente.path) {
                audioTemporaire = attente
                message = "Une prise interrompue a été retrouvée. Sauvegardez-la avant de commencer une nouvelle session."
            }
        } catch { message = "Vos notes n’ont pas pu être ouvertes. Aucun contenu n’a été remplacé." }
        NotificationCenter.default.addObserver(self, selector: #selector(interruptionAudio), name: AVAudioSession.interruptionNotification, object: nil)
    }

    var actif: Bool { etat != .repos }

    func demarrer(dictee: Bool) {
        guard !actif else { return }
        guard !audioEnAttente else {
            message = "Sauvegardez la note vocale en attente avant une nouvelle prise."
            return
        }
        message = nil
        let id = UUID()
        session = id
        etat = .preparation
        preparation = Task {
            do {
                let micro = await withCheckedContinuation { suite in
                    AVAudioSession.sharedInstance().requestRecordPermission { suite.resume(returning: $0) }
                }
                guard micro else { throw Echec("Autorisez le microphone dans Réglages > Autis.") }
                if dictee {
                    let autorisation = await withCheckedContinuation { suite in
                        SFSpeechRecognizer.requestAuthorization { suite.resume(returning: $0) }
                    }
                    guard autorisation == .authorized else { throw Echec("Autorisez la reconnaissance vocale dans Réglages > Confidentialité et sécurité.") }
                }
                try Task.checkCancellation()
                guard session == id else { return }
                guard UIApplication.shared.applicationState == .active else { throw Echec("Revenez dans Autis pour commencer à dicter.") }
                let audio = AVAudioSession.sharedInstance()
                try audio.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
                try audio.setActive(true)
                if dictee { try commencerDictee(id) } else { try commencerNote() }
                veilleAvantCapture = UIApplication.shared.isIdleTimerDisabled
                UIApplication.shared.isIdleTimerDisabled = true
                debut = Date()
                if dictee { limite = Task {
                    try? await Task.sleep(nanoseconds: 55_000_000_000)
                    guard !Task.isCancelled, session == id else { return }
                    arreter()
                } }
            } catch {
                guard session == id else { return }
                message = (error as? Echec)?.texte ?? "Le micro est indisponible. Réessayez."
                nettoyer()
            }
        }
    }

    private func commencerDictee(_ id: UUID) throws {
        guard let reco = SFSpeechRecognizer(locale: Locale(identifier: "fr-FR")), reco.isAvailable, reco.supportsOnDeviceRecognition else {
            throw Echec("La reconnaissance locale du français est indisponible sur cet iPhone. Vérifiez la langue et la dictée dans Réglages, puis réessayez. Vous pouvez enregistrer une note vocale en attendant.")
        }
        self.reco = reco
        let demande = SFSpeechAudioBufferRecognitionRequest()
        demande.requiresOnDeviceRecognition = true
        demande.shouldReportPartialResults = true
        if #available(iOS 16, *) { demande.addsPunctuation = true }
        requete = demande
        avantDictee = texte
        let moteur = AVAudioEngine()
        self.moteur = moteur
        let entree = moteur.inputNode
        let format = entree.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else { throw Echec("Aucun microphone disponible.") }
        entree.installTap(onBus: 0, bufferSize: 1024, format: format) { tampon, _ in demande.append(tampon) }
        reconnaissance = reco.recognitionTask(with: demande) { [weak self] resultat, erreur in
            Task { @MainActor in
                guard let self, self.session == id else { return }
                if let resultat {
                    let nouveau = resultat.bestTranscription.formattedString
                    self.texte = self.avantDictee + (self.avantDictee.isEmpty || self.avantDictee.last?.isWhitespace == true ? "" : " ") + nouveau
                    if resultat.isFinal { self.nettoyer(); return }
                }
                if erreur != nil {
                    self.message = "La reconnaissance s’est interrompue. Le texte déjà reconnu est conservé."
                    self.nettoyer()
                }
            }
        }
        moteur.prepare()
        try moteur.start()
        etat = .dictee
    }

    private func commencerNote() throws {
        guard let bibliotheque else { throw Echec("Stockage des sessions indisponible.") }
        let url = bibliotheque.dossier.appendingPathComponent("session-en-attente.m4a")
        audioTemporaire = url
        let r = try AVAudioRecorder(url: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue])
        r.delegate = self
        // Le fichier doit rester accessible lorsque l’iPhone se verrouille pendant une session.
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
        enregistreur = r
        guard r.record() else { throw Echec("L’enregistrement n’a pas pu commencer.") }
        etat = .noteVocale
    }

    func arreter() {
        relacherVeille()
        limite?.cancel()
        limite = nil
        debut = nil
        if etat == .dictee {
            moteur?.stop()
            moteur?.inputNode.removeTap(onBus: 0)
            moteur = nil
            requete?.endAudio()
            etat = .finalisation
            let id = session
            limite = Task {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled, session == id else { return }
                message = "Le texte reconnu est conservé. Vous pouvez le relire et le corriger."
                nettoyer()
            }
        } else if etat == .noteVocale {
            enregistreur?.stop()
            do {
                guard let bibliotheque, let audioTemporaire else { throw Echec("Stockage des notes indisponible.") }
                try bibliotheque.enregistrer(texte: "", audio: audioTemporaire)
                notes = try bibliotheque.charger()
                message = "Note vocale enregistrée sur cet iPhone."
                nettoyer()
            } catch {
                // Le fichier temporaire reste disponible pour un nouvel essai de sauvegarde.
                etat = .repos
                message = "La note n’a pas pu être sauvegardée. Réessayez avant de quitter Autis."
            }
        }
    }

    func sauverAudioEnAttente() {
        guard audioTemporaire != nil, let bibliotheque, let audioTemporaire else { return }
        do {
            try bibliotheque.enregistrer(texte: "", audio: audioTemporaire)
            notes = try bibliotheque.charger()
            nettoyer()
            message = "Note vocale enregistrée."
        } catch { message = "L’enregistrement reste en attente. Libérez de l’espace puis réessayez." }
    }

    var audioEnAttente: Bool { audioTemporaire != nil && etat == .repos }

    func annuler() {
        preparation?.cancel()
        if etat == .dictee || etat == .finalisation { texte = avantDictee }
        nettoyer()
        message = "Prise annulée."
    }

    private func nettoyer() {
        relacherVeille()
        session = nil
        limite?.cancel(); limite = nil
        moteur?.stop(); moteur?.inputNode.removeTap(onBus: 0); moteur = nil
        requete?.endAudio(); reconnaissance?.cancel()
        requete = nil; reconnaissance = nil; reco = nil
        enregistreur?.stop(); enregistreur = nil
        if let audioTemporaire { try? FileManager.default.removeItem(at: audioTemporaire) }
        audioTemporaire = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        etat = .repos; debut = nil
        sauverBrouillon()
    }

    func sauverTexte() {
        do {
            guard let bibliotheque else { throw Echec("Stockage indisponible.") }
            try bibliotheque.enregistrer(texte: texte)
            notes = try bibliotheque.charger()
            message = "Texte enregistré dans vos notes."
        } catch { message = "Le texte n’a pas pu être enregistré. Le brouillon reste affiché." }
    }

    func supprimer(_ note: NoteMobile) {
        do { try bibliotheque?.supprimer(note); notes = try bibliotheque?.charger() ?? [] }
        catch { message = "La note n’a pas pu être supprimée." }
    }
    func urlAudio(_ note: NoteMobile) -> URL? { bibliotheque?.urlAudio(note) }
    func sauverBrouillon() {
        sauvegarde?.cancel()
        do { try bibliotheque?.sauverBrouillon(texte) }
        catch { message = "Le brouillon n’a pas pu être sauvegardé. Copiez votre texte avant de fermer Autis." }
    }
    private func programmerSauvegarde() {
        sauvegarde?.cancel()
        sauvegarde = Task {
            try? await Task.sleep(nanoseconds: 700_000_000)
            guard !Task.isCancelled else { return }
            sauverBrouillon()
        }
    }
    func passerEnArrierePlan() {
        if etat == .dictee { arreter() }
        sauverBrouillon()
    }
    private func relacherVeille() {
        if let avant = veilleAvantCapture { UIApplication.shared.isIdleTimerDisabled = avant }
        veilleAvantCapture = nil
    }
    @objc private func interruptionAudio(_ notification: Notification) {
        guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              type == AVAudioSession.InterruptionType.began.rawValue else { return }
        if etat == .dictee || etat == .noteVocale {
            arreter()
            message = "Le système a interrompu le microphone. La prise a été sauvegardée ; démarrez une nouvelle prise pour continuer."
        }
    }
    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        Task { @MainActor in
            guard self.enregistreur === recorder else { return }
            self.arreter()
            self.message = "L’enregistrement a été interrompu."
        }
    }
    private struct Echec: Error { let texte: String; init(_ texte: String) { self.texte = texte } }
}
