import Foundation

public struct NoteMobile: Identifiable, Codable, Equatable, Sendable {
    public let id: UUID
    public let date: Date
    public let texte: String
    public let audio: Bool
    public var titre: String { audio ? "Note vocale" : String(texte.prefix(64)) }
}

public enum ErreurBibliotheque: Error { case texteVide, noteInvalide }

// Une note par dossier : texte et audio se suppriment ensemble, sans index partagé à désynchroniser.
public struct BibliothequeMobile: Sendable {
    public let dossier: URL
    public init(dossier: URL) throws {
        self.dossier = dossier
        try FileManager.default.createDirectory(at: dossier, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
    }

    public func charger() throws -> [NoteMobile] {
        try FileManager.default.contentsOfDirectory(at: dossier, includingPropertiesForKeys: nil)
            .filter { UUID(uuidString: $0.lastPathComponent) != nil }
            .map { try JSONDecoder().decode(NoteMobile.self, from: Data(contentsOf: $0.appendingPathComponent("note.json"))) }
            .sorted { $0.date > $1.date }
    }

    @discardableResult public func enregistrer(texte: String, audio: URL? = nil, date: Date = Date()) throws -> NoteMobile {
        let texte = texte.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !texte.isEmpty || audio != nil else { throw ErreurBibliotheque.texteVide }
        let note = NoteMobile(id: UUID(), date: date, texte: texte, audio: audio != nil)
        let destination = dossier.appendingPathComponent(note.id.uuidString)
        let attente = dossier.appendingPathComponent(".attente-\(note.id.uuidString)")
        try FileManager.default.createDirectory(at: attente, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: attente) }
        try JSONEncoder().encode(note).write(to: attente.appendingPathComponent("note.json"), options: .atomic)
        if let audio { try FileManager.default.copyItem(at: audio, to: attente.appendingPathComponent("audio.m4a")) }
        try FileManager.default.moveItem(at: attente, to: destination)
        return note
    }

    public func urlAudio(_ note: NoteMobile) -> URL? {
        note.audio ? dossier.appendingPathComponent(note.id.uuidString).appendingPathComponent("audio.m4a") : nil
    }

    public func supprimer(_ note: NoteMobile) throws {
        try FileManager.default.removeItem(at: dossier.appendingPathComponent(note.id.uuidString))
    }

    public func sauverBrouillon(_ texte: String) throws {
        try Data(texte.utf8).write(to: dossier.appendingPathComponent("brouillon.txt"), options: .atomic)
    }

    public func brouillon() throws -> String {
        let url = dossier.appendingPathComponent("brouillon.txt")
        return FileManager.default.fileExists(atPath: url.path) ? try String(contentsOf: url, encoding: .utf8) : ""
    }
}
