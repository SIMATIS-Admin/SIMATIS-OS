import Foundation
import Testing
@testable import VisioCore

private actor ServeurCarnet: ServeurNotesAutis {
    var disponible = false
    var recus: [String: Data] = [:]
    var appels = 0
    func ouvrir() { disponible = true }
    func deposerDicteeAutis(id: String, audio: Data) async throws {
        guard disponible else { throw URLError(.notConnectedToInternet) }
        appels += 1
        try await Task.sleep(nanoseconds: 20_000_000)
        recus[id] = audio
    }
}

@Suite struct FileNotesAutisTests {
    let dossier = FileManager.default.temporaryDirectory.appendingPathComponent("notes-autis-test-\(UUID().uuidString)")
    @Test func conserveLeSonHorsLigneEtReprendApresRedemarrage() async throws {
        defer { try? FileManager.default.removeItem(at: dossier) }
        let serveur = ServeurCarnet()
        let file = try FileNotesAutis(dossier: dossier, serveur: serveur)
        let id = try await file.conserver(audio: Data("Son fictif".utf8))
        await file.vider()
        #expect(await file.enAttente() == 1)
        let reprise = try FileNotesAutis(dossier: dossier, serveur: serveur)
        await serveur.ouvrir()
        await reprise.vider()
        #expect(await serveur.recus[id] == Data("Son fictif".utf8))
        #expect(await reprise.enAttente() == 0)
        await reprise.vider()
        #expect(await serveur.appels == 1)
    }
    @Test func lesEnvoisSimultanesPartagentLeMemeAccuseDeReception() async throws {
        defer { try? FileManager.default.removeItem(at: dossier) }
        let serveur = ServeurCarnet()
        await serveur.ouvrir()
        let file = try FileNotesAutis(dossier: dossier, serveur: serveur)
        let id = try await file.conserver(audio: Data("Son fictif".utf8))
        async let premier: Void = file.envoyer(id)
        async let second: Void = file.envoyer(id)
        _ = try await (premier, second)
        #expect(await serveur.appels == 1)
        #expect(await file.enAttente() == 0)
    }
    @Test func unFichierEndommageNeBloquePasLesAutresNotes() async throws {
        defer { try? FileManager.default.removeItem(at: dossier) }
        let serveur = ServeurCarnet()
        await serveur.ouvrir()
        let file = try FileNotesAutis(dossier: dossier, serveur: serveur)
        let id = try await file.conserver(audio: Data("Son fictif".utf8))
        try Data("incomplet".utf8).write(to: dossier.appendingPathComponent("\(UUID().uuidString).json"))
        await file.vider()
        #expect(await serveur.recus[id] != nil)
        #expect(await file.enAttente() == 1)
    }
}
