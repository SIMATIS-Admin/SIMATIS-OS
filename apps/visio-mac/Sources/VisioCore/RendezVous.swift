import Foundation

// Un rendez-vous proche, tel que l'OS le liste pour l'enregistrement.
public struct RendezVousProche: Equatable, Sendable {
    public let id: String
    public let titre: String
    public let debut: Date
    public let fin: Date
    public let lienVisio: String?

    public init(id: String, titre: String, debut: Date, fin: Date, lienVisio: String?) {
        self.id = id
        self.titre = titre
        self.debut = debut
        self.fin = fin
        self.lienVisio = lienVisio
    }
}

private struct RendezVousJSON: Decodable {
    let id: String
    let titre: String
    let debut: String?
    let fin: String?
    let lienVisio: String?
}

public func lireDateISO(_ texte: String?) -> Date? {
    guard let texte else { return nil }
    let precis = ISO8601DateFormatter()
    precis.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return precis.date(from: texte) ?? ISO8601DateFormatter().date(from: texte)
}

// Les rendez-vous sans date ne se proposent pas : on ne saurait pas les ordonner.
public func decoderRendezVous(_ data: Data) throws -> [RendezVousProche] {
    try JSONDecoder().decode([RendezVousJSON].self, from: data).compactMap { r in
        guard let debut = lireDateISO(r.debut) else { return nil }
        return RendezVousProche(id: r.id, titre: r.titre, debut: debut,
                                fin: lireDateISO(r.fin) ?? debut.addingTimeInterval(3_600),
                                lienVisio: r.lienVisio)
    }
}

// Celui qu'on s'apprête à enregistrer : en cours, le dernier commencé (une journée bloquée ne masque
// pas une réunion), sinon celui qui commence dans les dix minutes.
public func rendezVousDuMoment(_ liste: [RendezVousProche], maintenant: Date) -> RendezVousProche? {
    let enCours = liste.filter { $0.debut <= maintenant && maintenant < $0.fin }
    if let dernier = enCours.max(by: { $0.debut < $1.debut }) { return dernier }
    return liste.filter { $0.debut > maintenant && $0.debut.timeIntervalSince(maintenant) <= 600 }
        .min { $0.debut < $1.debut }
}

// Celui qui a lieu maintenant d'abord, puis les autres du plus proche au plus éloigné de l'heure.
public func ordonnerPourEnregistrer(_ liste: [RendezVousProche], maintenant: Date) -> [RendezVousProche] {
    func distance(_ r: RendezVousProche) -> TimeInterval {
        if r.debut <= maintenant && maintenant <= r.fin { return 0 }
        return min(abs(r.debut.timeIntervalSince(maintenant)), abs(r.fin.timeIntervalSince(maintenant)))
    }
    return liste.sorted { distance($0) < distance($1) }
}
