import Foundation
import Testing
@testable import VisioCore

@Suite struct ChronoTests {
    private let debut = Date(timeIntervalSince1970: 1_000)
    private func apres(_ secondes: TimeInterval) -> Date { debut.addingTimeInterval(secondes) }

    @Test func neCompteQueLeTempsEnregistre() {
        var chrono = Chrono(debut: debut)
        #expect(chrono.secondes(apres(30)) == 30)
        chrono.pause(apres(60))
        #expect(chrono.enPause)
        #expect(chrono.secondes(apres(600)) == 60)
        chrono.reprendre(apres(600))
        #expect(!chrono.enPause)
        #expect(chrono.secondes(apres(610)) == 70)
    }

    @Test func deuxPausesDeSuiteNeComptentQuUneFois() {
        var chrono = Chrono(debut: debut)
        chrono.pause(apres(10))
        chrono.pause(apres(50))
        #expect(chrono.secondes(apres(90)) == 10)
        chrono.reprendre(apres(100))
        chrono.reprendre(apres(150))
        #expect(chrono.secondes(apres(160)) == 70)
    }
}
