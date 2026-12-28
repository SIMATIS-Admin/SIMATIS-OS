import AVFoundation
import Testing
@testable import VisioCore

struct NiveauSonoreTests {
    private func tampon(_ amplitude: Float) -> AVAudioPCMBuffer {
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
        let t = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 480)!
        t.frameLength = 480
        for i in 0..<480 { t.floatChannelData![0][i] = i % 2 == 0 ? amplitude : -amplitude }
        return t
    }

    @Test func mesureEntreLeSilenceEtLePleinVolume() {
        #expect(niveauSonore(tampon(0)) == 0)
        #expect(niveauSonore(tampon(1)) == 1)
        let voix = niveauSonore(tampon(0.1))
        #expect(voix > 0.6 && voix < 0.7)
    }

    // Écouter sans parler, dans une pièce calme, n'est pas un micro débranché.
    @Test func unePieceCalmeResteEntendue() {
        let souffle = niveauSonore(tampon(0.0002))
        #expect(souffle > 0 && souffle < 0.05)
    }

    @Test func laJaugeDitDepuisQuandUnePisteEstMuette() {
        let jauge = JaugeNiveau()
        let depart = Date(timeIntervalSince1970: 1_000)
        jauge.demarrer(maintenant: depart)
        #expect(jauge.niveau(.moi, maintenant: depart) == 0)
        jauge.noter(tampon(0.1), piste: .moi, maintenant: depart.addingTimeInterval(4))
        #expect(jauge.niveau(.moi, maintenant: depart.addingTimeInterval(4)) > 0.6)
        #expect(jauge.muetteDepuis(.moi, maintenant: depart.addingTimeInterval(6)) == 2)
        #expect(jauge.muetteDepuis(.autres, maintenant: depart.addingTimeInterval(6)) == 6)
        // Plus aucun tampon : la dernière valeur ne doit pas rester affichée.
        #expect(jauge.niveau(.moi, maintenant: depart.addingTimeInterval(6)) == 0)
        jauge.noter(tampon(0), piste: .moi, maintenant: depart.addingTimeInterval(7))
        #expect(jauge.muetteDepuis(.moi, maintenant: depart.addingTimeInterval(9)) == 5)
    }

    @Test func leChronoCompteLesHeures() {
        #expect([0, 65, 3_725].map(chrono) == ["00:00", "01:05", "1:02:05"])
    }
}
