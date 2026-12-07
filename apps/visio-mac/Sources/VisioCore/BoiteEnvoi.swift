import Foundation

// Ce qu'Autis demande à l'OS pour lui remettre un enregistrement.
public protocol PorteOS: Sendable {
    func ouvrirSession(rendezVousId: String?) async throws -> String
    func envoyerMorceau(sessionId: String, piste: Piste, rang: Int, debutMs: Int,
                        mime: String, audio: Data) async throws
    func clore(sessionId: String) async throws
    func rendezVousDeSession(_ sessionId: String) async throws -> String?
}

extension OsClient: PorteOS {
    public func rendezVousDeSession(_ sessionId: String) async throws -> String? {
        try await enregistrements().first { $0.id == sessionId }?.rdvId
    }
}

// Le son est d'abord gardé sur le Mac : chaque enregistrement a son dossier (morceaux + fiche), et un
// morceau n'est effacé qu'une fois reçu par l'OS. Une coupure, même longue, ne fait donc rien perdre :
// l'envoi reprend au passage suivant, y compris après un redémarrage de l'appli.
public actor BoiteEnvoi {
    struct Morceau: Codable, Equatable {
        let piste: String
        let rang: Int
        let debutMs: Int
        let fichier: String
    }

    struct Fiche: Codable {
        var rendezVousId: String?
        var sessionId: String?
        var morceaux: [Morceau] = []
        // La capture est finie : une fois tout envoyé, la session sera close.
        var termine = false
    }

    private let racine: URL
    private let os: PorteOS
    private var surAbandon: @Sendable (String) -> Void
    private var passe: Task<Bool, Never>?
    private var relancer = false

    public init(racine: URL, os: PorteOS, surAbandon: @escaping @Sendable (String) -> Void = { _ in }) {
        self.racine = racine
        self.os = os
        self.surAbandon = surAbandon
    }

    public func quandAbandon(_ action: @escaping @Sendable (String) -> Void) {
        surAbandon = action
    }

    // Rend l'identifiant local de l'enregistrement ; aucun appel à l'OS ici, la capture peut partir hors ligne.
    public func commencer(rendezVousId: String?) throws -> String {
        // Le nom commence par l'heure : l'ordre alphabétique des dossiers est l'ordre des enregistrements.
        let id = String(format: "%.6f", Date().timeIntervalSince1970) + "-" + UUID().uuidString
        try FileManager.default.createDirectory(at: dossier(id), withIntermediateDirectories: true)
        try ecrire(Fiche(rendezVousId: rendezVousId), id)
        return id
    }

    // Range le fichier du morceau dans le dossier de l'enregistrement.
    public func ajouter(_ id: String, piste: Piste, rang: Int, debutMs: Int, fichier: URL) throws {
        let nom = "\(piste.rawValue)-\(rang).m4a"
        let cible = dossier(id).appendingPathComponent(nom)
        try? FileManager.default.removeItem(at: cible)
        try FileManager.default.moveItem(at: fichier, to: cible)
        try modifier(id) { $0.morceaux.append(Morceau(piste: piste.rawValue, rang: rang, debutMs: debutMs, fichier: nom)) }
    }

    public func terminer(_ id: String) throws {
        try modifier(id) { $0.termine = true }
    }

    // Au lancement de l'appli, aucune capture ne tourne : ce qui est resté en route est terminé.
    public func reprendreApresRelance() throws {
        for id in identifiants() {
            try terminer(id)
        }
    }

    public func morceauxEnAttente() -> Int {
        identifiants().reduce(0) { $0 + ((try? lire($1).morceaux.count) ?? 0) }
    }

    // Envoie tout ce qui peut l'être. Rend false si l'OS n'a pas répondu (le reste attend le passage
    // suivant). Un seul passage à la fois : un appel pendant un passage en relance un autre à la fin.
    @discardableResult
    public func vider() async -> Bool {
        if let enCours = passe {
            relancer = true
            return await enCours.value
        }
        let t = Task { await self.passes() }
        passe = t
        return await t.value
    }

    private func passes() async -> Bool {
        while true {
            relancer = false
            let ok = await unePasse()
            if !relancer || !ok {
                passe = nil
                return ok
            }
        }
    }

    private func unePasse() async -> Bool {
        // Dans l'ordre : un enregistrement ne part qu'après le précédent.
        for id in identifiants() {
            do {
                try await envoyer(id)
            } catch {
                return false
            }
        }
        return true
    }

    // Pendant chaque appel à l'OS, l'enregistreur peut ranger un morceau ou terminer l'enregistrement :
    // la fiche est donc relue après chaque appel, jamais gardée en mémoire d'un appel à l'autre.
    private func envoyer(_ id: String) async throws {
        if try lire(id).sessionId == nil {
            let session = try await ouvrir(try lire(id).rendezVousId)
            try modifier(id) { $0.sessionId = session }
        }
        while true {
            let fiche = try lire(id)
            guard let session = fiche.sessionId else { return }
            guard let m = fiche.morceaux.first else { break }
            let url = dossier(id).appendingPathComponent(m.fichier)
            if let audio = try? Data(contentsOf: url), let piste = Piste(rawValue: m.piste) {
                do {
                    try await os.envoyerMorceau(sessionId: session, piste: piste, rang: m.rang,
                                                debutMs: m.debutMs, mime: "audio/mp4", audio: audio)
                } catch let e as OsErreur where e.statut == 409 {
                    // L'OS clôt seul une session restée 10 minutes sans son : la suite part dans une
                    // nouvelle session du même rendez-vous.
                    let rdv = try await os.rendezVousDeSession(session) ?? fiche.rendezVousId
                    let nouvelle = try await ouvrir(rdv)
                    try modifier(id) {
                        $0.rendezVousId = rdv
                        $0.sessionId = nouvelle
                    }
                    continue
                } catch let e as OsErreur where e.statut == 404 {
                    abandonner(id, "Un enregistrement supprimé dans l'OS n'a pas été envoyé.")
                    return
                }
            }
            try modifier(id) { $0.morceaux.removeAll { $0 == m } }
            try? FileManager.default.removeItem(at: url)
        }
        let fiche = try lire(id)
        guard fiche.termine, fiche.morceaux.isEmpty, let session = fiche.sessionId else { return }
        do {
            try await os.clore(sessionId: session)
        } catch let e as OsErreur where e.statut == 404 {
            // Supprimé dans l'OS entre-temps : rien à clore.
        }
        try? FileManager.default.removeItem(at: dossier(id))
    }

    // Un rendez-vous disparu de l'OS : l'enregistrement devient libre plutôt que d'être perdu.
    private func ouvrir(_ rendezVousId: String?) async throws -> String {
        do {
            return try await os.ouvrirSession(rendezVousId: rendezVousId)
        } catch let e as OsErreur where e.statut == 404 && rendezVousId != nil {
            return try await os.ouvrirSession(rendezVousId: nil)
        }
    }

    private func abandonner(_ id: String, _ message: String) {
        try? FileManager.default.removeItem(at: dossier(id))
        surAbandon(message)
    }

    private func identifiants() -> [String] {
        let noms = (try? FileManager.default.contentsOfDirectory(atPath: racine.path)) ?? []
        return noms.filter { FileManager.default.fileExists(atPath: fichierFiche($0).path) }.sorted()
    }

    private func dossier(_ id: String) -> URL { racine.appendingPathComponent(id, isDirectory: true) }
    private func fichierFiche(_ id: String) -> URL { dossier(id).appendingPathComponent("fiche.json") }

    private func lire(_ id: String) throws -> Fiche {
        try JSONDecoder().decode(Fiche.self, from: Data(contentsOf: fichierFiche(id)))
    }

    private func modifier(_ id: String, _ changement: (inout Fiche) -> Void) throws {
        var fiche = try lire(id)
        changement(&fiche)
        try ecrire(fiche, id)
    }

    private func ecrire(_ fiche: Fiche, _ id: String) throws {
        try JSONEncoder().encode(fiche).write(to: fichierFiche(id), options: .atomic)
    }
}

// La ligne affichée tant que du son attend sur le Mac.
public func texteEnAttente(_ morceaux: Int) -> String? {
    guard morceaux > 0 else { return nil }
    let quoi = morceaux == 1 ? "1 morceau de son attend" : "\(morceaux) morceaux de son attendent"
    return "\(quoi) sur le Mac : envoi à l'OS dès qu'il répondra."
}
