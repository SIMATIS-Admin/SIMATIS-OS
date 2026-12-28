import Foundation

private func normaliser(_ texte: String) -> String {
    texte.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
        .lowercased()
        .replacingOccurrences(of: "[^a-z0-9 ]", with: " ", options: .regularExpression)
        .replacingOccurrences(of: " +", with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
}

private let commande = #"\b((arrete|arret|stop|stoppe|termine|fin)( de)?( l| d)? ?enregistrement|(arrete|stop|stoppe|termine) (de |d )?(l )?enregistrer)"#
private let politesse = #"( maintenant| merci| s il te plait| s il vous plait)*$"#
// Après ces mots, on parle de l'enregistrement (« à la fin de », « l'arrêt de », « quand il arrête »).
private let recit: Set<String> = ["la", "l", "une", "un", "cette", "cet", "sa", "en", "de", "d", "des",
                                  "je", "j", "tu", "il", "elle", "qui", "ne", "n", "pas", "si", "quand"]
private let condition: Set<String> = ["si", "quand", "qu", "que", "lorsqu", "lorsque", "des"]

// La phrase complète qui arrête l'enregistrement, à condition d'être la dernière entendue. Un
// simple « stop » ne suffit pas : il faut nommer l'enregistrement.
public func finitParCommandeArret(_ texte: String) -> Bool {
    let t = normaliser(texte)
    guard let ordre = t.range(of: commande + politesse, options: .regularExpression) else { return false }
    let avant = t[..<ordre.lowerBound].split(separator: " ").map(String.init)
    guard let dernier = avant.last else { return true }
    if recit.contains(dernier) { return false }
    return !(dernier == "on" && avant.dropLast().last.map(condition.contains) == true)
}

// Un ordre est suivi d'un silence ; une phrase ordinaire, elle, continue. On n'arrête qu'après ce
// silence, car la reconnaissance livre le texte mot à mot.
public struct SuiviArretVocal: Sendable {
    public static let silence: TimeInterval = 1.5
    private var ordre: TimeInterval?

    public init() {}

    public mutating func entendre(_ texte: String, a instant: TimeInterval) {
        guard finitParCommandeArret(texte) else { ordre = nil; return }
        if ordre == nil { ordre = instant }
    }

    public func confirme(a instant: TimeInterval) -> Bool {
        ordre.map { instant - $0 >= Self.silence } ?? false
    }
}
