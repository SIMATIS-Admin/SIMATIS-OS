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
    @Published private(set) var noteID: String?
    let relais = RelaisDictee()
    var montrerResultat: (() -> Void)?
    private let os: OsClient
    private let notes: FileNotesAutis?
    private var capture: CaptureDictee?
    private var tache: Task<Void, Never>?
    private var limite: Task<Void, Never>?
    private var session: UUID?
    private var cible: CibleInsertion?
    private var depuisRaccourci = false
    private let veille = ResteEveille()

    init(os: OsClient, notes: FileNotesAutis?) { self.os = os; self.notes = notes }
    var actif: Bool { etat != .repos }

    func basculer(microVisio: Bool, cible: CibleInsertion? = nil, depuisRaccourci: Bool = false) {
        if etat == .ecoute { arreter(); return }
        guard etat == .repos else { return }
        let id = UUID()
        session = id
        noteID = nil
        texte = ""
        self.cible = cible
        self.depuisRaccourci = depuisRaccourci
        etat = .preparation
        message = nil
        echec = false
        tache = Task {
            do {
                guard notes != nil else {
                    throw OsErreur(statut: 0, message: "Le dossier de sauvegarde ne peut pas être ouvert. Vérifiez l’espace disponible puis relancez Autis.")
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
                veille.activer()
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
        veille.relacher()
        etat = .transcription
        tache = Task {
            do {
                let son = try capture.terminer()
                guard let notes else { throw OsErreur(statut: 0, message: "La sauvegarde locale est indisponible.") }
                let note = try await notes.conserver(audio: son)
                noteID = note
                try await notes.envoyer(note)
                let resultat = try await os.attendreNoteAutis(note)
                try Task.checkCancellation()
                guard session == id else { return }
                texte = resultat.texte
                let relecture = resultat.relectureEchouee ? " La relecture IA n’a pas abouti : relisez-le." : ""
                if let cible, cible.inserer(resultat.texte) {
                    message = "Texte inséré. La note est aussi conservée dans Mes notes." + relecture
                } else if depuisRaccourci, !AutorisationInsertion.accordee {
                    message = "Texte prêt à copier. Pour qu’il s’écrive seul dans vos applications, choisissez « Autoriser Autis »." + relecture
                    montrerResultat?()
                } else {
                    message = "Dictée sauvegardée dans Mes notes. Relisez-la avant de l’envoyer au second cerveau." + relecture
                    montrerResultat?()
                }
            } catch {
                guard session == id else { return }
                message = (error as? OsErreur)?.message ?? (noteID == nil
                    ? "La dictée n’a pas pu être sauvegardée. Vérifiez l’espace disponible avant de recommencer."
                    : "La dictée est conservée. Vérifiez Tailscale ; la synchronisation reprendra avec le Mac mini.")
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
        message = noteID == nil ? "Dictée annulée." : "La note est conservée. Retrouvez-la dans Mes notes dès sa synchronisation."
    }

    private func nettoyer() {
        veille.relacher()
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
