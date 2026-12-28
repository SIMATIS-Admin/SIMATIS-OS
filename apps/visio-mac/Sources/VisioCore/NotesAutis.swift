import CryptoKit
import Foundation

public struct NoteCommuneAutis: Decodable, Sendable {
    public struct Relecture: Decodable, Sendable {
        public let etat: String
        public let erreur: String?
    }
    public let relecture: Relecture?
    public var attendRelecture: Bool { relecture?.etat == "attente" || relecture?.etat == "en_cours" }
    public struct Morceau: Decodable, Sendable {
        public let rang: Int
        public let etat: String
        public let empreinte: String
        public let erreur: String?
    }
    public let id: String
    public let texte: String
    public let termine: Bool
    public let morceaux: [Morceau]
}

public struct DicteeTranscrite: Equatable, Sendable {
    public let texte: String
    public let relectureEchouee: Bool
    public init(texte: String, relectureEchouee: Bool) {
        self.texte = texte
        self.relectureEchouee = relectureEchouee
    }
}

public protocol ServeurNotesAutis: Sendable {
    func deposerDicteeAutis(id: String, audio: Data) async throws
}

extension OsClient: ServeurNotesAutis {
    public var adresseAutis: URL { base.appendingPathComponent("autis/") }

    public func adresseNoteAutis(_ id: String) -> URL {
        var c = URLComponents(url: adresseAutis, resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "note", value: id)]
        return c.url!
    }

    private func notesURL(_ chemin: String) -> URL {
        base.appendingPathComponent("api/autis/\(chemin)")
    }

    private func notesJSON(_ chemin: String, methode: String, corps: [String: Any]) async throws -> Data {
        var r = URLRequest(url: notesURL(chemin), timeoutInterval: 30)
        r.httpMethod = methode
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        r.httpBody = try JSONSerialization.data(withJSONObject: corps)
        return try await envoyer(r)
    }

    public func lireNoteAutis(_ id: String) async throws -> NoteCommuneAutis {
        try JSONDecoder().decode(NoteCommuneAutis.self,
            from: try await envoyer(URLRequest(url: notesURL("notes/\(id)"), timeoutInterval: 30)))
    }

    public func deposerDicteeAutis(id: String, audio: Data) async throws {
        guard UUID(uuidString: id) != nil, !audio.isEmpty, audio.count <= 8_000_000 else {
            throw OsErreur(statut: 0, message: "La dictée ne peut pas être sauvegardée.")
        }
        var existante: NoteCommuneAutis?
        do { existante = try await lireNoteAutis(id) }
        catch let e as OsErreur where e.statut == 404 {
            _ = try await notesJSON("notes/\(id)", methode: "PUT", corps: [
                "titre": "Note dictée sur Mac", "texte": "", "revision": 0,
            ])
        }
        // Un accusé de réception perdu ne doit ni doubler le son ni écraser une relecture.
        let hash = SHA256.hash(data: audio).map { String(format: "%02x", $0) }.joined()
        let recu = existante?.morceaux.contains { $0.rang == 0 && $0.empreinte == hash } == true
        if recu && existante?.termine == true { return }
        if !recu {
            var r = URLRequest(url: notesURL("notes/\(id)/morceaux/0"), timeoutInterval: 60)
            r.httpMethod = "POST"
            r.setValue("audio/mp4", forHTTPHeaderField: "content-type")
            r.httpBody = audio
            _ = try await envoyer(r)
        }
        _ = try await notesJSON("notes/\(id)/terminer", methode: "POST", corps: ["nombre": 1])
    }

    public func attendreNoteAutis(_ id: String, pause: @Sendable () async throws -> Void = {
        try await Task.sleep(nanoseconds: 1_000_000_000)
    }) async throws -> DicteeTranscrite {
        let fin = Date().addingTimeInterval(600)
        while Date() < fin {
            try Task.checkCancellation()
            let n = try await lireNoteAutis(id)
            if let echec = n.morceaux.first(where: { $0.etat == "echec" }) {
                throw OsErreur(statut: 0, message: echec.erreur ?? "Le son est conservé. Réessayez depuis Mes notes.")
            }
            if !n.attendRelecture && n.termine && !n.morceaux.isEmpty && n.morceaux.allSatisfy({ $0.etat == "pret" }) {
                guard !n.texte.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw OsErreur(statut: 0, message: "Aucune parole reconnue. Le son reste conservé dans Mes notes.")
                }
                // La relecture améliore le texte ; son échec ne doit pas en priver l'utilisateur.
                return DicteeTranscrite(texte: n.texte, relectureEchouee: n.relecture?.etat == "echec")
            }
            try await pause()
        }
        throw OsErreur(statut: 0, message: "La transcription continue sur le Mac mini. Retrouvez-la dans Mes notes.")
    }
}

// Une dictée terminée reste sur disque jusqu'à réception du son ET de sa fin par le serveur.
public actor FileNotesAutis {
    private struct Dictee: Codable { let id: String; let audio: Data }
    private let dossier: URL
    private let serveur: any ServeurNotesAutis
    private var envois: [String: Task<Void, Error>] = [:]
    private var vidageActif = false
    public init(dossier: URL, serveur: any ServeurNotesAutis) throws {
        self.dossier = dossier
        self.serveur = serveur
        try FileManager.default.createDirectory(at: dossier, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
    }
    public func conserver(audio: Data) throws -> String {
        let id = UUID().uuidString.lowercased()
        let chemin = dossier.appendingPathComponent("\(id).json")
        try JSONEncoder().encode(Dictee(id: id, audio: audio)).write(to: chemin, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: chemin.path)
        return id
    }
    public func envoyer(_ id: String) async throws {
        if let tache = envois[id] { try await tache.value; return }
        let tache = Task { try await envoyerUne(id) }
        envois[id] = tache
        defer { envois[id] = nil }
        try await tache.value
    }
    private func envoyerUne(_ id: String) async throws {
        guard UUID(uuidString: id) != nil else { throw OsErreur(statut: 0, message: "Note invalide.") }
        let chemin = dossier.appendingPathComponent("\(id).json")
        guard FileManager.default.fileExists(atPath: chemin.path) else { return }
        let dictee = try JSONDecoder().decode(Dictee.self, from: Data(contentsOf: chemin))
        try await serveur.deposerDicteeAutis(id: dictee.id, audio: dictee.audio)
        // L'acteur peut être réentrant pendant le réseau ; un deuxième accusé de réception est bénin.
        if FileManager.default.fileExists(atPath: chemin.path) { try FileManager.default.removeItem(at: chemin) }
    }
    public func enAttente() -> Int { fichiers().count }
    public func vider() async {
        guard !vidageActif else { return }
        vidageActif = true
        defer { vidageActif = false }
        for fichier in fichiers() { try? await envoyer(fichier.deletingPathExtension().lastPathComponent) }
    }
    private func fichiers() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: dossier, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "json" && UUID(uuidString: $0.deletingPathExtension().lastPathComponent) != nil }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
}
