import AVFoundation
import Foundation
import Testing
@testable import VisioCore

struct CaptureDicteeTests {
    @Test func encodeEtFermeLaDicteeSansMicro() throws {
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        let tampon = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_000)!
        tampon.frameLength = 16_000
        tampon.floatChannelData![0].initialize(repeating: 0, count: 16_000)
        let capture = try CaptureDictee()
        capture.alimenter(tampon)
        let donnees = try capture.terminer()
        #expect(donnees.count > 0)
        capture.alimenter(tampon)
        #expect(throws: (any Error).self) { try capture.terminer() }
    }

    @Test func annulationNeRendPasDeSon() throws {
        let capture = try CaptureDictee()
        capture.annuler()
        #expect(throws: (any Error).self) { try capture.terminer() }
    }
}
