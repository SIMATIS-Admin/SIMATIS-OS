import Testing
import Foundation
@testable import VisioCore

// Faux OS : joignable ou non, sessions closes à la demande, et journal de ce qu'il a reçu.
actor FauxOsEnregistrement: ServeurEnregistrement {
    var joignable = true
    var sessions: [String] = []
    var closes: Set<String> = []
    var recus: [String] = []
    var echecsMorceau = 0
    var refuseTout = false

    func regler(joignable: Bool) { self.joignable = joignable }
    func fermerParLOS(_ id: String) { closes.insert(id) }
    func faireEchouerProchainMorceau() { echecsMorceau += 1 }
    func refuserTout() { refuseTout = true }

    func ouvrirSession(rendezVousId: String?) async throws -> String {
        guard joignable else { throw URLError(.notConnectedToInternet) }
        let id = "s\(sessions.count + 1)"
        sessions.append(id)
        return id
    }

    func envoyerMorceau(sessionId: String, piste: Piste, rang: Int, debutMs: Int,
                        mime: String, audio: Data) async throws {
        guard joignable else { throw URLError(.notConnectedToInternet) }
        if echecsMorceau > 0 {
            echecsMorceau -= 1
            throw OsErreur(statut: 502, message: "passerelle")
        }
        if refuseTout { throw OsErreur(statut: 404, message: "Session introuvable") }
        if closes.contains(sessionId) { throw OsErreur(statut: 409, message: "Session close") }
        recus.append("\(sessionId)/\(piste.rawValue)/\(rang)/\(String(decoding: audio, as: UTF8.self))")
    }

    func clore(sessionId: String) async throws {
        guard joignable else { throw URLError(.notConnectedToInternet) }
        closes.insert(sessionId)
        recus.append("\(sessionId)/fin")
    }
}

@Suite struct FileEnvoiTests {
    let dossier = FileManager.default.temporaryDirectory
        .appendingPathComponent("file-envoi-\(UUID().uuidString)", isDirectory: true)

    private func morceau(_ texte: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).m4a")
        try Data(texte.utf8).write(to: url)
        return url
    }

    @Test func enregistreSansOSPuisEnvoieToutDansLOrdreQuandIlRevient() async throws {
        let serveur = FauxOsEnregistrement()
        await serveur.regler(joignable: false)
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: "rdv")
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        try await file.ajouter(id, fichier: try morceau("b"), piste: .autres, rang: 0, debutMs: 0)
        try await file.ajouter(id, fichier: try morceau("c"), piste: .moi, rang: 1, debutMs: 30_000)
        try await file.terminer(id)

        #expect(await file.vider() == false)
        #expect(await file.enAttente() == 3)
        #expect(await serveur.recus.isEmpty)

        await serveur.regler(joignable: true)
        #expect(await file.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s1/autres/0/b", "s1/moi/1/c", "s1/fin"])
        #expect(await file.enAttente() == 0)
        let restes = try FileManager.default.contentsOfDirectory(atPath: dossier.path)
        #expect(restes.isEmpty)
    }

    @Test func reprendApresUnRedemarrageDAutis() async throws {
        let serveur = FauxOsEnregistrement()
        await serveur.regler(joignable: false)
        let avant = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await avant.nouvelEnregistrement(rendezVousId: nil)
        try await avant.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        try await avant.terminer(id)
        _ = await avant.vider()

        await serveur.regler(joignable: true)
        let apres = try FileEnvoi(dossier: dossier, serveur: serveur)
        #expect(await apres.enAttente() == 1)
        #expect(await apres.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s1/fin"])
    }

    @Test func gardeUnMorceauRefuseEtLeRenvoieAuPassageSuivant() async throws {
        let serveur = FauxOsEnregistrement()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: nil)
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        #expect(await file.vider() == false) // enregistrement pas terminé : rien à clore encore
        await serveur.faireEchouerProchainMorceau()
        try await file.ajouter(id, fichier: try morceau("b"), piste: .moi, rang: 1, debutMs: 30_000)
        #expect(await file.vider() == false)
        #expect(await file.enAttente() == 1)
        try await file.terminer(id)
        #expect(await file.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s1/moi/1/b", "s1/fin"])
    }

    @Test func ouvreUneNouvelleSessionSiLOSACloLaPremiere() async throws {
        let serveur = FauxOsEnregistrement()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: "rdv")
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        _ = await file.vider()
        // Coupure de plus de 10 minutes : l'OS a clos la session de lui-même.
        await serveur.fermerParLOS("s1")
        try await file.ajouter(id, fichier: try morceau("b"), piste: .moi, rang: 1, debutMs: 30_000)
        try await file.terminer(id)
        #expect(await file.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s2/moi/1/b", "s2/fin"])
    }

    @Test func deuxVidagesSimultanesNEnvoientRienDeuxFois() async throws {
        let serveur = FauxOsEnregistrement()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: nil)
        for rang in 0..<5 {
            try await file.ajouter(id, fichier: try morceau("m\(rang)"), piste: .moi, rang: rang,
                                   debutMs: rang * 30_000)
        }
        try await file.terminer(id)
        async let un = file.vider()
        async let deux = file.vider()
        _ = await (un, deux)
        _ = await file.vider()
        #expect(await serveur.recus.count == 6)
        #expect(await serveur.sessions == ["s1"])
    }

    @Test func closAuRedemarrageUnEnregistrementInterrompuParLArretDAutis() async throws {
        let serveur = FauxOsEnregistrement()
        await serveur.regler(joignable: false)
        let avant = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await avant.nouvelEnregistrement(rendezVousId: nil)
        try await avant.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        // Autis quitte en pleine visio : `terminer` n'est jamais appelé.

        await serveur.regler(joignable: true)
        let apres = try FileEnvoi(dossier: dossier, serveur: serveur)
        #expect(await apres.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s1/fin"])
        #expect(try FileManager.default.contentsOfDirectory(atPath: dossier.path).isEmpty)
    }

    @Test func neTournePasEnRondSiLOSRefuseToujoursLesMorceaux() async throws {
        let serveur = FauxOsEnregistrement()
        await serveur.refuserTout()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: nil)
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        try await file.terminer(id)
        #expect(await file.vider() == false)
        #expect(await file.enAttente() == 1)
        #expect(await serveur.sessions.count <= 2)
    }

    @Test func ouvreTouteDeSuiteLaSessionDUnRendezVous() async throws {
        let serveur = FauxOsEnregistrement()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: "rdv")
        #expect(await file.sessionOuverte(id) == "s1")
        #expect(await file.sessionOuverte(id) == "s1")
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        try await file.terminer(id)
        #expect(await file.vider() == true)
        #expect(await serveur.recus == ["s1/moi/0/a", "s1/fin"])
        #expect(await file.sessionOuverte(id) == nil)
    }

    @Test func unEnregistrementLibreAttendDuSonAvantDExisterDansLOS() async throws {
        let serveur = FauxOsEnregistrement()
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: nil)
        #expect(await file.sessionOuverte(id) == nil)
        #expect(await serveur.sessions.isEmpty)
        try await file.ajouter(id, fichier: try morceau("a"), piste: .moi, rang: 0, debutMs: 0)
        _ = await file.vider()
        #expect(await file.sessionOuverte(id) == "s1")
    }

    @Test func sansReseauLaSessionSOuvrePlusTard() async throws {
        let serveur = FauxOsEnregistrement()
        await serveur.regler(joignable: false)
        let file = try FileEnvoi(dossier: dossier, serveur: serveur)
        let id = try await file.nouvelEnregistrement(rendezVousId: "rdv")
        #expect(await file.sessionOuverte(id) == nil)
        await serveur.regler(joignable: true)
        #expect(await file.sessionOuverte(id) == "s1")
    }
}
