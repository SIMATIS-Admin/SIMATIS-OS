import Foundation

// Empêche la veille du Mac tant qu'un enregistrement tourne : sans ce verrou, le Mac s'endort
// au bout de quelques minutes sans clavier ni souris, en pleine visio, et la capture s'arrête.
// L'écran reste allumé aussi : la capture du son passe par celle de l'écran (ScreenCaptureKit).
// Le verrou ne retient pas un MacBook dont on ferme le capot : macOS l'endort quoi qu'il arrive.
public final class ResteEveille: @unchecked Sendable {
    private let commencer: () -> NSObjectProtocol
    private let finir: (NSObjectProtocol) -> Void
    private let verrou = NSLock()
    private var activite: NSObjectProtocol?

    public init(
        commencer: @escaping () -> NSObjectProtocol = {
            ProcessInfo.processInfo.beginActivity(
                options: [.userInitiated, .idleSystemSleepDisabled, .idleDisplaySleepDisabled],
                reason: "Enregistrement d'une visio en cours")
        },
        finir: @escaping (NSObjectProtocol) -> Void = { ProcessInfo.processInfo.endActivity($0) }
    ) {
        self.commencer = commencer
        self.finir = finir
    }

    public var actif: Bool {
        verrou.lock(); defer { verrou.unlock() }
        return activite != nil
    }

    public func activer() {
        verrou.lock(); defer { verrou.unlock() }
        if activite == nil { activite = commencer() }
    }

    public func relacher() {
        verrou.lock(); defer { verrou.unlock() }
        if let a = activite {
            finir(a)
            activite = nil
        }
    }
}
