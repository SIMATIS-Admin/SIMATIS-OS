import Testing
import Foundation
import IOKit.pwr_mgt
@testable import VisioCore

@Suite(.serialized) struct ResteEveilleTests {
    final class Compteur: @unchecked Sendable {
        var debuts = 0
        var fins = 0
    }

    private func veilleSimulee(_ c: Compteur) -> ResteEveille {
        ResteEveille(
            commencer: { c.debuts += 1; return NSObject() },
            finir: { _ in c.fins += 1 })
    }

    @Test func activerPuisRelacherPoseEtRetireUnSeulVerrou() {
        let c = Compteur()
        let veille = veilleSimulee(c)
        #expect(!veille.actif)
        veille.activer()
        #expect(veille.actif)
        veille.relacher()
        #expect(!veille.actif)
        #expect(c.debuts == 1)
        #expect(c.fins == 1)
    }

    @Test func activerDeuxFoisNePoseQuUnVerrou() {
        let c = Compteur()
        let veille = veilleSimulee(c)
        veille.activer()
        veille.activer()
        veille.relacher()
        veille.relacher()
        #expect(c.debuts == 1)
        #expect(c.fins == 1)
    }

    @Test func relacherSansAvoirActiveNeFaitRien() {
        let c = Compteur()
        veilleSimulee(c).relacher()
        #expect(c.fins == 0)
    }

    // Le vrai verrou : macOS le voit bien parmi ceux de ce processus, et il disparaît au relâchement.
    @Test func leVraiVerrouEmpecheLaVeilleDuMac() {
        let veille = ResteEveille()
        veille.activer()
        #expect(verrousDeCeProcessus().contains("PreventUserIdleSystemSleep"))
        veille.relacher()
        #expect(!verrousDeCeProcessus().contains("PreventUserIdleSystemSleep"))
    }

    private func verrousDeCeProcessus() -> [String] {
        var parProcessus: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsByProcess(&parProcessus) == kIOReturnSuccess,
              let dico = parProcessus?.takeRetainedValue() as? [NSNumber: [[String: Any]]]
        else { return [] }
        let moi = NSNumber(value: ProcessInfo.processInfo.processIdentifier)
        return (dico[moi] ?? []).compactMap { $0[kIOPMAssertionTypeKey] as? String }
    }
}
