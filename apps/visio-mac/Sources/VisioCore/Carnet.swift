import Foundation

// Les trois rubriques du carnet, avec les mots que le carnet web emploie (web/src/autis/appli.ts).
public enum RubriqueAutis: String, CaseIterable, Sendable {
    case enregistrements, scribe, classeur
}

// Ce que l'application demande au carnet affiché dans sa fenêtre.
public enum OrdreCarnet: Equatable, Sendable {
    case rubrique(RubriqueAutis)
    case parler
    case taire
    /// Une visio prend ou rend le micro : il ne se partage ni avec le scribe, ni avec une prise.
    case visio(Bool)

    public var javascript: String {
        "window.dispatchEvent(new CustomEvent('autis-appli',{detail:\(detail)}))"
    }

    private var detail: String {
        switch self {
        case .rubrique(let r): return #"{"ordre":"rubrique","valeur":"\#(r.rawValue)"}"#
        case .parler: return #"{"ordre":"parler"}"#
        case .taire: return #"{"ordre":"taire"}"#
        case .visio(let enCours): return #"{"ordre":"visio","valeur":\#(enCours)}"#
        }
    }
}

// Où se trouve l'utilisateur. Le carnet peut se déplacer seul (un lien vers les archives, un retour)
// et l'annonce ; l'application, elle, possède ses propres réglages, affichés par-dessus le carnet.
public struct NavigationAutis: Equatable, Sendable {
    private enum Lieu: Equatable { case carnet, reglagesMac, reglagesCarnet }
    private var lieu = Lieu.carnet
    /// La rubrique ouverte, ou celle qui attend derrière les réglages.
    public private(set) var derniere = RubriqueAutis.enregistrements

    public init() {}

    public var rubrique: RubriqueAutis? { lieu == .carnet ? derniere : nil }
    public var carnetVisible: Bool { lieu != .reglagesMac }
    public var dansLesReglages: Bool { lieu != .carnet }

    public mutating func aller(_ r: RubriqueAutis) {
        derniere = r
        lieu = .carnet
    }

    public mutating func ouvrirReglagesMac() { lieu = .reglagesMac }
    public mutating func ouvrirReglagesCarnet() { lieu = .reglagesCarnet }

    /// Ce que le carnet annonce. Derrière les réglages du Mac, il ne les referme pas.
    public mutating func recu(_ valeur: String) {
        if let r = RubriqueAutis(rawValue: valeur) {
            derniere = r
            if lieu == .reglagesCarnet { lieu = .carnet }
        } else if valeur == "reglages", lieu == .carnet {
            lieu = .reglagesCarnet
        }
    }
}

// Un raccourci pressé avant que le carnet soit prêt attend un instant, pas davantage : le micro ne
// doit pas s'ouvrir de lui-même au retour de la connexion.
public struct DemandeScribe: Sendable {
    private static let validite: TimeInterval = 10
    private var date: Date?

    public init() {}

    public mutating func demander(_ maintenant: Date) { date = maintenant }
    public mutating func annuler() { date = nil }

    public mutating func prendre(_ maintenant: Date) -> Bool {
        defer { date = nil }
        return date.map { maintenant.timeIntervalSince($0) < Self.validite } ?? false
    }
}

extension OsClient {
    /// Le carnet dans la fenêtre du Mac, qui porte elle-même les rubriques et les réglages.
    public var adresseCarnet: URL {
        base.appendingPathComponent("autis/").appending(queryItems: [
            URLQueryItem(name: "cadre", value: "mac"),
            URLQueryItem(name: "reglages", value: "appli"),
            URLQueryItem(name: "rubriques", value: "appli"),
        ])
    }
}
