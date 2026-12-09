import Foundation

extension OsClient {
    private func dicteeURL(_ chemin: String = "") -> URL {
        let url = base.appendingPathComponent("api/i/\(instance)/dictees")
        return chemin.isEmpty ? url : url.appendingPathComponent(chemin)
    }

    public func dicteeDisponible() async throws -> Bool {
        let data = try await envoyer(URLRequest(url: dicteeURL("disponibilite")))
        struct Disponibilite: Decodable { let disponible: Bool }
        return try JSONDecoder().decode(Disponibilite.self, from: data).disponible
    }

    // Son et résultat restent éphémères : une dictée n'entre pas dans l'historique des visios.
    public func transcrireDictee(audio: Data, pause: @Sendable () async throws -> Void = {
        try await Task.sleep(nanoseconds: 700_000_000)
    }) async throws -> String {
        guard !audio.isEmpty, audio.count <= 8_000_000 else {
            throw OsErreur(statut: 0, message: "Dictée vide ou trop volumineuse (8 Mo maximum).")
        }
        try Task.checkCancellation()
        var r = URLRequest(url: dicteeURL())
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        r.httpBody = try JSONSerialization.data(withJSONObject: ["mime": "audio/mp4", "audio": audio.base64EncodedString()])
        struct Travail: Decodable { let id: String }
        let id = try JSONDecoder().decode(Travail.self, from: try await envoyer(r)).id
        do {
            let texte = try await attendreDictee(id, pause: pause)
            await effacerDictee(id)
            return texte
        } catch {
            await effacerDictee(id)
            throw error
        }
    }

    private func effacerDictee(_ id: String) async {
        // Le nettoyage doit aussi se terminer quand la tâche de dictée a été annulée.
        await Task.detached {
            var suppression = URLRequest(url: dicteeURL(id), timeoutInterval: 10)
            suppression.httpMethod = "DELETE"
            _ = try? await envoyer(suppression)
        }.value
    }

    private func attendreDictee(_ id: String, pause: @Sendable () async throws -> Void) async throws -> String {
        struct Resultat: Decodable { let statut: String; let texte: String?; let erreur: String? }
        let fin = Date().addingTimeInterval(180)
        while Date() < fin {
            try Task.checkCancellation()
            let resultat = try JSONDecoder().decode(Resultat.self, from: try await envoyer(URLRequest(url: dicteeURL(id))))
            if resultat.statut == "erreur" {
                throw OsErreur(statut: 0, message: resultat.erreur ?? "La transcription a échoué.")
            }
            if resultat.statut == "terminee" {
                guard let texte = resultat.texte?.trimmingCharacters(in: .whitespacesAndNewlines), !texte.isEmpty else {
                    throw OsErreur(statut: 0, message: "Aucune parole reconnue. Réessayez près du micro.")
                }
                return texte
            }
            try await pause()
        }
        throw OsErreur(statut: 0, message: "La transcription a pris trop de temps. Réessayez.")
    }
}
