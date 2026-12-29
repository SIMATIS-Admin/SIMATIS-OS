import Foundation

// Ce que l'OS peut demander à Autis pendant un enregistrement.
public enum CommandeAutis: String, Sendable {
    case pause, reprendre, arreter
}

// Le temps réellement enregistré : les pauses ne comptent pas.
public struct Chrono: Sendable, Equatable {
    private var acquis: TimeInterval = 0
    private var depuis: Date?

    public init(debut: Date) { depuis = debut }

    public var enPause: Bool { depuis == nil }

    public func secondes(_ maintenant: Date) -> TimeInterval {
        acquis + (depuis.map { max(0, maintenant.timeIntervalSince($0)) } ?? 0)
    }

    public mutating func pause(_ maintenant: Date) {
        acquis = secondes(maintenant)
        depuis = nil
    }

    public mutating func reprendre(_ maintenant: Date) {
        if depuis == nil { depuis = maintenant }
    }
}
