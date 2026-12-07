import Testing
import Foundation
@testable import VisioCore

// Petit compteur partagé entre les tâches du test.
actor Journal {
    var lignes: [String] = []
    func ajouter(_ l: String) { lignes.append(l) }
}

// Un OS factice : on peut le rendre injoignable, ou clore une session comme le fait le vrai OS
// après 10 minutes sans son.
actor FauxOS: PorteOS {
    var joignable = true
    private var lenteur: UInt64 = 0
    private var compteur = 0
    private var sessions: [String: (rdv: String, close: Bool)] = [:]
    private(set) var recus: [String] = []
    private(set) var closes: [String] = []
    private(set) var ouvertures: [String?] = []

    func rendre(joignable: Bool) { self.joignable = joignable }
    func ralentir(_ nanosecondes: UInt64) { lenteur = nanosecondes }
    func fermerParLOS(_ id: String) { sessions[id]?.close = true }
    func supprimerDansLOS(_ id: String) { sessions[id] = nil }

    private func verifier() throws {
        guard joignable else { throw URLError(.cannotFindHost) }
    }

    func ouvrirSession(rendezVousId: String?) async throws -> String {
        try verifier()
        ouvertures.append(rendezVousId)
        compteur += 1
        let id = "s\(compteur)"
        sessions[id] = (rdv: rendezVousId ?? "libre-\(compteur)", close: false)
        return id
    }

    func envoyerMorceau(sessionId: String, piste: Piste, rang: Int, debutMs: Int,
                        mime: String, audio: Data) async throws {
        try verifier()
        if lenteur > 0 { try await Task.sleep(nanoseconds: lenteur) }
        guard let s = sessions[sessionId] else { throw OsErreur(statut: 404, message: "Session introuvable") }
        if s.close { throw OsErreur(statut: 409, message: "Session close") }
        recus.append("\(sessionId)/\(piste.rawValue)/\(rang)/\(String(decoding: audio, as: UTF8.self))")
    }

    func clore(sessionId: String) async throws {
        try verifier()
        guard sessions[sessionId] != nil else { throw OsErreur(statut: 404, message: "Session introuvable") }
        sessions[sessionId]?.close = true
        closes.append(sessionId)
    }

    func rendezVousDeSession(_ sessionId: String) async throws -> String? {
        try verifier()
        return sessions[sessionId]?.rdv
    }
}

private func dossierTemporaire() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("boite-\(UUID().uuidString)", isDirectory: true)
}

// Un morceau de son fictif, écrit là où l'enregistreur le laisse.
private func morceau(_ texte: String) throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).m4a")
    try Data(texte.utf8).write(to: url)
    return url
}

private func fichiersRestants(_ racine: URL) -> Int {
    let tout = FileManager.default.enumerator(at: racine, includingPropertiesForKeys: nil)?.allObjects ?? []
    return tout.compactMap { $0 as? URL }.filter { $0.pathExtension == "m4a" }.count
}

@Suite struct BoiteEnvoiTests {
    @Test func demarreSansLOSEtEnvoieToutQuandIlRevient() async throws {
        let os = FauxOS()
        await os.rendre(joignable: false)
        let racine = dossierTemporaire()
        let boite = BoiteEnvoi(racine: racine, os: os)
        let id = try await boite.commencer(rendezVousId: "rdv-1")
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        try await boite.ajouter(id, piste: .autres, rang: 0, debutMs: 0, fichier: try morceau("b"))
        try await boite.terminer(id)

        #expect(await boite.vider() == false)
        #expect(await boite.morceauxEnAttente() == 2)
        #expect(fichiersRestants(racine) == 2)

        await os.rendre(joignable: true)
        #expect(await boite.vider() == true)
        #expect(await os.recus == ["s1/moi/0/a", "s1/autres/0/b"])
        #expect(await os.ouvertures == ["rdv-1"])
        #expect(await os.closes == ["s1"])
        #expect(await boite.morceauxEnAttente() == 0)
        #expect(fichiersRestants(racine) == 0)
    }

    @Test func uneCoupureEnCoursDeRouteNePerdAucunMorceau() async throws {
        let os = FauxOS()
        let boite = BoiteEnvoi(racine: dossierTemporaire(), os: os)
        let id = try await boite.commencer(rendezVousId: nil)
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        #expect(await boite.vider() == true)

        await os.rendre(joignable: false)
        try await boite.ajouter(id, piste: .moi, rang: 1, debutMs: 30_000, fichier: try morceau("b"))
        for _ in 0..<10 { #expect(await boite.vider() == false) }

        await os.rendre(joignable: true)
        try await boite.ajouter(id, piste: .moi, rang: 2, debutMs: 60_000, fichier: try morceau("c"))
        try await boite.terminer(id)
        #expect(await boite.vider() == true)
        #expect(await os.recus == ["s1/moi/0/a", "s1/moi/1/b", "s1/moi/2/c"])
        #expect(await os.ouvertures == [nil])
        #expect(await os.closes == ["s1"])
    }

    @Test func unEnregistrementEnCoursNestPasClos() async throws {
        let os = FauxOS()
        let racine = dossierTemporaire()
        let boite = BoiteEnvoi(racine: racine, os: os)
        let id = try await boite.commencer(rendezVousId: "rdv-1")
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        #expect(await boite.vider() == true)
        #expect(await os.closes.isEmpty)
        // La session est ouverte tout de suite, même avant le premier morceau.
        _ = try await boite.commencer(rendezVousId: "rdv-2")
        _ = await boite.vider()
        #expect(await os.ouvertures == ["rdv-1", "rdv-2"])
    }

    @Test func sessionCloseParLOSApresUneLongueCoupure() async throws {
        let os = FauxOS()
        let boite = BoiteEnvoi(racine: dossierTemporaire(), os: os)
        let id = try await boite.commencer(rendezVousId: nil)
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        _ = await boite.vider()

        // Plus de 10 minutes sans son : l'OS a clos la session de lui-même.
        await os.fermerParLOS("s1")
        try await boite.ajouter(id, piste: .moi, rang: 1, debutMs: 30_000, fichier: try morceau("b"))
        try await boite.terminer(id)
        #expect(await boite.vider() == true)
        // La suite part dans une nouvelle session du même rendez-vous, sans rien perdre.
        #expect(await os.recus == ["s1/moi/0/a", "s2/moi/1/b"])
        #expect(await os.ouvertures == [nil, "libre-1"])
        #expect(await os.closes == ["s2"])
    }

    @Test func reprendApresUnArretBrutalDeLappli() async throws {
        let os = FauxOS()
        await os.rendre(joignable: false)
        let racine = dossierTemporaire()
        let avant = BoiteEnvoi(racine: racine, os: os)
        let id = try await avant.commencer(rendezVousId: "rdv-1")
        try await avant.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        _ = await avant.vider()

        // L'appli redémarre : aucun enregistrement ne tourne, ceux laissés en route sont terminés.
        await os.rendre(joignable: true)
        let apres = BoiteEnvoi(racine: racine, os: os)
        try await apres.reprendreApresRelance()
        #expect(await apres.morceauxEnAttente() == 1)
        #expect(await apres.vider() == true)
        #expect(await os.recus == ["s1/moi/0/a"])
        #expect(await os.closes == ["s1"])
        #expect(fichiersRestants(racine) == 0)
    }

    @Test func unEnregistrementSupprimeDansLOSEstAbandonne() async throws {
        let os = FauxOS()
        let messages = Journal()
        let racine = dossierTemporaire()
        let boite = BoiteEnvoi(racine: racine, os: os, surAbandon: { m in Task { await messages.ajouter(m) } })
        let id = try await boite.commencer(rendezVousId: "rdv-1")
        _ = await boite.vider()
        await os.supprimerDansLOS("s1")
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        try await boite.terminer(id)
        #expect(await boite.vider() == true)
        #expect(await boite.morceauxEnAttente() == 0)
        #expect(fichiersRestants(racine) == 0)
        try? await Task.sleep(nanoseconds: 50_000_000)
        #expect(await messages.lignes.count == 1)
    }

    @Test func unMorceauRangePendantUnEnvoiNestPasOublie() async throws {
        let os = FauxOS()
        await os.ralentir(100_000_000)
        let racine = dossierTemporaire()
        let boite = BoiteEnvoi(racine: racine, os: os)
        let id = try await boite.commencer(rendezVousId: nil)
        try await boite.ajouter(id, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        let passe = Task { await boite.vider() }
        try await Task.sleep(nanoseconds: 30_000_000)
        // Pendant l'envoi de « a » : un nouveau morceau arrive et l'enregistrement se termine.
        try await boite.ajouter(id, piste: .moi, rang: 1, debutMs: 30_000, fichier: try morceau("b"))
        try await boite.terminer(id)
        _ = await passe.value
        await os.ralentir(0)
        #expect(await boite.vider() == true)
        #expect(await os.recus == ["s1/moi/0/a", "s1/moi/1/b"])
        #expect(await os.closes == ["s1"])
        #expect(fichiersRestants(racine) == 0)
    }

    @Test func envoieLesEnregistrementsDansLOrdre() async throws {
        let os = FauxOS()
        await os.rendre(joignable: false)
        let boite = BoiteEnvoi(racine: dossierTemporaire(), os: os)
        let premier = try await boite.commencer(rendezVousId: "rdv-1")
        try await boite.ajouter(premier, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("a"))
        try await boite.terminer(premier)
        let second = try await boite.commencer(rendezVousId: "rdv-2")
        try await boite.ajouter(second, piste: .moi, rang: 0, debutMs: 0, fichier: try morceau("b"))
        try await boite.terminer(second)

        await os.rendre(joignable: true)
        #expect(await boite.vider() == true)
        #expect(await os.recus == ["s1/moi/0/a", "s2/moi/0/b"])
        #expect(await os.closes == ["s1", "s2"])
    }
}

@Suite struct TexteEnAttenteTests {
    @Test func rienQuandToutEstParti() {
        #expect(texteEnAttente(0) == nil)
    }

    @Test func accordeSelonLeNombre() {
        #expect(texteEnAttente(1) == "1 morceau de son attend sur le Mac : envoi à l'OS dès qu'il répondra.")
        #expect(texteEnAttente(4) == "4 morceaux de son attendent sur le Mac : envoi à l'OS dès qu'il répondra.")
    }
}
