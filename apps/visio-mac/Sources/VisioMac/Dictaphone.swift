import AppKit
import AVFoundation
import Foundation
import VisioCore

final class RelaisDictee: @unchecked Sendable {
    private let verrou = NSLock()
    private var capture: CaptureDictee?
    func installer(_ valeur: CaptureDictee?) { verrou.lock(); capture = valeur; verrou.unlock() }
    func alimenter(_ tampon: AVAudioPCMBuffer) {
        verrou.lock()
        defer { verrou.unlock() }
        capture?.alimenter(tampon)
    }
}

@MainActor
final class Dictaphone: ObservableObject {
    enum Etat { case repos, preparation, ecoute, transcription }
    @Published private(set) var etat = Etat.repos
    @Published var texte = ""
    @Published var message: String?
    @Published var echec = false
    @Published private(set) var debut: Date?
    let relais = RelaisDictee()
    var montrerResultat: (() -> Void)?
    private let os: OsClient
    private var capture: CaptureDictee?
    private var tache: Task<Void, Never>?
    private var limite: Task<Void, Never>?
    private var session: UUID?
    private var cible: CibleInsertion?

    init(os: OsClient) { self.os = os }
    var actif: Bool { etat != .repos }

    func basculer(microVisio: Bool, cible: CibleInsertion? = nil) {
        if etat == .ecoute { arreter(); return }
        guard etat == .repos else { return }
        let id = UUID()
        session = id
        self.cible = cible
        etat = .preparation
        message = nil
        echec = false
        tache = Task {
            do {
                guard try await os.dicteeDisponible() else {
                    throw OsErreur(statut: 0, message: "Démarrez le transcripteur local dans l’OS pour dicter.")
                }
                guard await AVCaptureDevice.requestAccess(for: .audio) else {
                    throw OsErreur(statut: 0, message: "Autorisez Autis à utiliser le micro dans Réglages Système > Confidentialité et sécurité > Microphone.")
                }
                try Task.checkCancellation()
                guard session == id else { return }
                let c = try CaptureDictee()
                capture = c
                if microVisio { relais.installer(c) } else { try c.demarrerMicro() }
                etat = .ecoute
                debut = Date()
                limite = Task {
                    try? await Task.sleep(nanoseconds: 120_000_000_000)
                    guard !Task.isCancelled, session == id else { return }
                    arreter()
                }
            } catch {
                guard session == id else { return }
                message = (error as? OsErreur)?.message ?? "Le microphone est indisponible. Réessayez."
                echec = true
                nettoyer()
                montrerResultat?()
            }
        }
    }

    func arreter() {
        guard etat == .ecoute, let capture, let id = session else { return }
        relais.installer(nil)
        limite?.cancel()
        limite = nil
        debut = nil
        etat = .transcription
        tache = Task {
            do {
                let son = try capture.terminer()
                let resultat = try await os.transcrireDictee(audio: son)
                try Task.checkCancellation()
                guard session == id else { return }
                texte = resultat
                if let cible, cible.inserer(resultat) {
                    message = "Texte inséré dans le champ choisi."
                } else {
                    message = "Dictée prête. Copiez le texte pour le coller dans votre champ."
                    montrerResultat?()
                }
            } catch {
                guard session == id else { return }
                message = (error as? OsErreur)?.message ?? "La transcription est indisponible. Vérifiez que l’OS est démarré."
                echec = true
                montrerResultat?()
            }
            guard session == id else { return }
            nettoyer()
        }
    }

    func annuler() {
        session = nil
        tache?.cancel()
        nettoyer()
        echec = false
        message = "Dictée annulée."
    }

    private func nettoyer() {
        relais.installer(nil)
        limite?.cancel()
        limite = nil
        capture?.annuler()
        capture = nil
        cible = nil
        session = nil
        debut = nil
        etat = .repos
    }
}
