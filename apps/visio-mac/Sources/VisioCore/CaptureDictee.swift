import AVFoundation
import Foundation

// Le même écrivain reçoit soit son propre micro, soit les buffers de la visio déjà en cours.
public final class CaptureDictee: @unchecked Sendable {
    private let file = DispatchQueue(label: "os.simatis.autis.dictee.audio")
    private let dossier: URL
    private let chemin: URL
    private var ecrivain: AVAudioFile?
    private var erreur: Error?
    private var ferme = false
    private var moteur: AVAudioEngine?

    public init() throws {
        dossier = FileManager.default.temporaryDirectory.appendingPathComponent("autis-dictee-\(UUID().uuidString)")
        chemin = dossier.appendingPathComponent("dictee.m4a")
        try FileManager.default.createDirectory(at: dossier, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
    }

    public func demarrerMicro() throws {
        let moteur = AVAudioEngine()
        let entree = moteur.inputNode
        let format = entree.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw OsErreur(statut: 0, message: "Aucun microphone disponible.")
        }
        entree.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] tampon, _ in
            self?.alimenter(tampon)
        }
        self.moteur = moteur
        moteur.prepare()
        try moteur.start()
    }

    public func alimenter(_ tampon: AVAudioPCMBuffer) {
        // Le buffer est réutilisé après le callback audio : son écriture doit finir avant le retour.
        file.sync {
            guard !ferme, erreur == nil else { return }
            do {
                if ecrivain == nil { ecrivain = try ouvrirFichierAAC(url: chemin, format: tampon.format) }
                try ecrivain?.write(from: tampon)
            } catch { erreur = error }
        }
    }

    public func terminer() throws -> Data {
        arreterMoteur()
        defer { try? FileManager.default.removeItem(at: dossier) }
        return try file.sync {
            ferme = true
            ecrivain = nil
            if let erreur { throw erreur }
            guard FileManager.default.fileExists(atPath: chemin.path) else {
                throw OsErreur(statut: 0, message: "Aucun son reçu du microphone.")
            }
            let son = try Data(contentsOf: chemin)
            guard !son.isEmpty, son.count <= 8_000_000 else {
                throw OsErreur(statut: 0, message: "Dictée vide ou trop volumineuse.")
            }
            return son
        }
    }

    public func annuler() {
        arreterMoteur()
        file.sync { ferme = true; ecrivain = nil }
        try? FileManager.default.removeItem(at: dossier)
    }

    private func arreterMoteur() {
        moteur?.stop()
        moteur?.inputNode.removeTap(onBus: 0)
        moteur = nil
    }

    deinit { annuler() }
}
