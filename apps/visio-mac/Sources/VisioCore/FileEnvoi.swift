import Foundation

// Ce dont la file a besoin de l'OS : ouvrir une session, recevoir un morceau, clore.
public protocol ServeurEnregistrement: Sendable {
    func ouvrirSession(rendezVousId: String?) async throws -> String
    func envoyerMorceau(sessionId: String, piste: Piste, rang: Int, debutMs: Int,
                        mime: String, audio: Data) async throws
    func clore(sessionId: String) async throws
}

extension OsClient: ServeurEnregistrement {}

// Enregistrer d'abord sur ce Mac, envoyer ensuite : chaque morceau est rangé dans un dossier
// durable avant tout envoi, et n'en sort qu'une fois reçu par l'OS. Un OS injoignable (pas de
// réseau, serveur arrêté, Tailscale coupé) ne fait donc ni échouer le démarrage ni perdre de son :
// la file réessaie, y compris après un redémarrage d'Autis ou du Mac.
public actor FileEnvoi {
    struct MorceauEnAttente: Codable, Equatable {
        var fichier: String
        var piste: String
        var rang: Int
        var debutMs: Int
    }

    struct Fiche: Codable {
        var rendezVousId: String?
        var sessionId: String?
        var termine = false
        var morceaux: [MorceauEnAttente] = []
    }

    private let dossier: URL
    private let serveur: ServeurEnregistrement
    private var fiches: [String: Fiche] = [:]
    private var enCours = false

    public init(dossier: URL, serveur: ServeurEnregistrement) throws {
        self.dossier = dossier
        self.serveur = serveur
        let fm = FileManager.default
        try fm.createDirectory(at: dossier, withIntermediateDirectories: true)
        // Ce qui restait d'une session précédente d'Autis repart avec le reste.
        for nom in (try? fm.contentsOfDirectory(atPath: dossier.path)) ?? [] {
            let url = dossier.appendingPathComponent(nom).appendingPathComponent("fiche.json")
            if let data = try? Data(contentsOf: url), var fiche = try? JSONDecoder().decode(Fiche.self, from: data) {
                // Autis vient de démarrer, donc rien n'enregistre : un enregistrement non terminé a
                // été coupé par l'arrêt d'Autis et doit être clos une fois envoyé.
                fiche.termine = true
                fiches[nom] = fiche
            }
        }
    }

    // Le nom commence par l'heure : les enregistrements partent dans l'ordre où ils ont été faits.
    public func nouvelEnregistrement(rendezVousId: String?) throws -> String {
        let id = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(8))"
        try FileManager.default.createDirectory(at: dossier.appendingPathComponent(id), withIntermediateDirectories: true)
        fiches[id] = Fiche(rendezVousId: rendezVousId)
        try sauver(id)
        return id
    }

    // Le fichier est déplacé dans la file : l'appelant n'a plus à s'en occuper.
    public func ajouter(_ id: String, fichier: URL, piste: Piste, rang: Int, debutMs: Int) throws {
        guard fiches[id] != nil else { return }
        let nom = "\(piste.rawValue)-\(rang).m4a"
        let cible = dossier.appendingPathComponent(id).appendingPathComponent(nom)
        try? FileManager.default.removeItem(at: cible)
        try FileManager.default.moveItem(at: fichier, to: cible)
        fiches[id]?.morceaux.append(MorceauEnAttente(fichier: nom, piste: piste.rawValue, rang: rang, debutMs: debutMs))
        try sauver(id)
    }

    public func terminer(_ id: String) throws {
        guard fiches[id] != nil else { return }
        fiches[id]?.termine = true
        try sauver(id)
    }

    // La session de l'OS. Celle d'un rendez-vous s'ouvre dès le départ : l'OS montre alors
    // l'enregistrement sans attendre le premier morceau. Un enregistrement libre attend d'avoir du
    // son, sans quoi un départ par erreur laisserait un rendez-vous vide.
    public func sessionOuverte(_ id: String) async -> String? {
        guard let fiche = fiches[id] else { return nil }
        if fiche.sessionId != nil || fiche.rendezVousId == nil { return fiche.sessionId }
        return await session(id)
    }

    // Morceaux encore sur ce Mac.
    public func enAttente() -> Int {
        fiches.values.reduce(0) { $0 + $1.morceaux.count }
    }

    // Envoie tout ce qui peut l'être. Vrai si la file est vide à la fin. S'arrête au premier
    // échec : le reste attend le passage suivant, dans le même ordre.
    @discardableResult
    public func vider() async -> Bool {
        guard !enCours else { return false }
        enCours = true
        defer { enCours = false }
        for id in fiches.keys.sorted() {
            guard await viderEnregistrement(id) else { return false }
        }
        return fiches.isEmpty
    }

    private func viderEnregistrement(_ id: String) async -> Bool {
        var nouvelleSessionOuverte = false
        while let fiche = fiches[id], let morceau = fiche.morceaux.first {
            guard let session = await session(id) else { return false }
            let url = dossier.appendingPathComponent(id).appendingPathComponent(morceau.fichier)
            guard let audio = try? Data(contentsOf: url), let piste = Piste(rawValue: morceau.piste) else {
                retirerPremier(id) // fichier illisible : rien à envoyer, on ne bloque pas la suite
                continue
            }
            do {
                try await serveur.envoyerMorceau(sessionId: session, piste: piste, rang: morceau.rang,
                                                  debutMs: morceau.debutMs, mime: "audio/mp4", audio: audio)
                try? FileManager.default.removeItem(at: url)
                retirerPremier(id)
            } catch let e as OsErreur where e.statut == 404 || e.statut == 409 {
                // L'OS a clos la session (coupure de plus de 10 min) : la suite va dans une nouvelle.
                // Une seule par passage, pour ne pas tourner en rond si l'OS refuse tout.
                guard !nouvelleSessionOuverte else { return false }
                nouvelleSessionOuverte = true
                fiches[id]?.sessionId = nil
                try? sauver(id)
            } catch {
                return false
            }
        }
        guard let fiche = fiches[id] else { return true }
        // Encore en cours d'enregistrement : rien à clore, on passe à la suite.
        guard fiche.termine else { return true }
        if let session = fiche.sessionId {
            do {
                try await serveur.clore(sessionId: session)
            } catch let e as OsErreur where e.statut == 404 || e.statut == 409 {
                // Déjà close par l'OS : rien à faire.
            } catch {
                return false
            }
        }
        fiches[id] = nil
        try? FileManager.default.removeItem(at: dossier.appendingPathComponent(id))
        return true
    }

    private func session(_ id: String) async -> String? {
        if let existante = fiches[id]?.sessionId { return existante }
        guard let rdv = fiches[id] else { return nil }
        guard let nouvelle = try? await serveur.ouvrirSession(rendezVousId: rdv.rendezVousId) else { return nil }
        fiches[id]?.sessionId = nouvelle
        try? sauver(id)
        return nouvelle
    }

    private func retirerPremier(_ id: String) {
        guard fiches[id]?.morceaux.isEmpty == false else { return }
        fiches[id]?.morceaux.removeFirst()
        try? sauver(id)
    }

    private func sauver(_ id: String) throws {
        guard let fiche = fiches[id] else { return }
        let data = try JSONEncoder().encode(fiche)
        try data.write(to: dossier.appendingPathComponent(id).appendingPathComponent("fiche.json"), options: .atomic)
    }
}
