import Foundation
import Testing
@testable import AutisMobileCore

struct BibliothequeTests {
    private func creer() throws -> BibliothequeMobile {
        try BibliothequeMobile(dossier: FileManager.default.temporaryDirectory.appendingPathComponent("autis-test-\(UUID().uuidString)"))
    }
    @Test func conserveTexteBrouillonEtOrdre() throws {
        let b = try creer()
        defer { try? FileManager.default.removeItem(at: b.dossier) }
        #expect(try b.charger().isEmpty)
        #expect(throws: ErreurBibliotheque.texteVide) { try b.enregistrer(texte: " \n") }
        let premier = try b.enregistrer(texte: " Commentaire fictif. ", date: Date(timeIntervalSince1970: 1))
        let dernier = try b.enregistrer(texte: "Autre note fictive.", date: Date(timeIntervalSince1970: 2))
        try b.sauverBrouillon("Brouillon à préserver.")
        let relu = try BibliothequeMobile(dossier: b.dossier)
        #expect(try relu.charger() == [dernier, premier])
        #expect(try relu.brouillon() == "Brouillon à préserver.")
        try relu.supprimer(premier)
        #expect(try relu.charger() == [dernier])
    }
    @Test func copieEtSupprimeAudioAvecLaNote() throws {
        let b = try creer()
        defer { try? FileManager.default.removeItem(at: b.dossier) }
        let source = b.dossier.appendingPathComponent("son-fictif.m4a")
        try Data("son-fictif".utf8).write(to: source)
        let note = try b.enregistrer(texte: "", audio: source)
        let url = try #require(b.urlAudio(note))
        #expect(try Data(contentsOf: url) == Data("son-fictif".utf8))
        #expect(FileManager.default.fileExists(atPath: source.path))
        try b.supprimer(note)
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }
    @Test func nePubliePasUneNoteDontAudioManque() throws {
        let b = try creer()
        defer { try? FileManager.default.removeItem(at: b.dossier) }
        #expect(throws: (any Error).self) { try b.enregistrer(texte: "", audio: b.dossier.appendingPathComponent("absent.m4a")) }
        #expect(try b.charger().isEmpty)
    }
}
