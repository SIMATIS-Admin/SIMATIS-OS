import Testing
import Foundation
@testable import VisioCore

@Suite struct DetecteurTests {
    private let t0 = Date(timeIntervalSince1970: 1_000_000)
    private func apres(_ s: TimeInterval) -> Date { t0.addingTimeInterval(s) }

    @Test func neRetientQueLesApplisDeReunion() {
        let apps = appsDeReunion(["com.apple.CoreSpeech", "com.microsoft.teams2.modulehost", "com.google.Chrome.helper",
                                  "com.heavylightapps.pasty", "us.zoom.xos", "com.apple.assistantd"])
        #expect(Set(apps) == ["com.microsoft.teams2.modulehost", "com.google.Chrome.helper", "us.zoom.xos"])
    }

    @Test func proposeApresQuelquesSecondesDeMicroOccupe() {
        var d = Detecteur()
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0)) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(4)) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(9)) == .proposer(["us.zoom.xos"]))
    }

    @Test func neProposeQuUneFoisParReunion() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0))
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(10)) != nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(20)) == nil)
        // Une autre réunion n'est proposée qu'après une vraie fin, pas une brève coupure du micro.
        _ = d.echantillon(apps: [], enregistre: false, maintenant: apres(30))
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(61)) == .retirerProposition)
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(70))
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(80)) == .proposer(["us.zoom.xos"]))
    }

    @Test func ignoreUnMicroOccupeTropBrievement() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0))
        _ = d.echantillon(apps: [], enregistre: false, maintenant: apres(3))
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(6)) == nil)
    }

    @Test func signaleQuandLaReunionSeTermineApresAvoirEteVue() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: true, maintenant: apres(0))
        #expect(d.echantillon(apps: [], enregistre: true, maintenant: apres(10)) == nil)
        #expect(d.echantillon(apps: [], enregistre: true, maintenant: apres(25)) == nil)
        #expect(d.echantillon(apps: [], enregistre: true, maintenant: apres(41)) == .signalerFin)
    }

    @Test func nArretePasSiLaReunionRepart() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: true, maintenant: apres(0))
        _ = d.echantillon(apps: [], enregistre: true, maintenant: apres(10))
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: true, maintenant: apres(20))
        #expect(d.echantillon(apps: [], enregistre: true, maintenant: apres(45)) == nil)
    }

    @Test func nArretePasUnEnregistrementSansReunion() {
        var d = Detecteur()
        for s in stride(from: 0.0, through: 120.0, by: 10.0) {
            #expect(d.echantillon(apps: [], enregistre: true, maintenant: apres(s)) == nil)
        }
    }
    @Test func gardeLaPropositionPendantUneLongueReunion() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0))
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(9)) == .proposer(["us.zoom.xos"]))
        for s in [30.0, 60.0, 300.0, 1800.0] {
            #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(s)) == nil)
        }
    }

    @Test func uneBreveCoupureNeFermePasLaPropositionEtNeLaRepetePas() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0))
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(9))
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(10)) == nil)
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(29)) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(30)) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(90)) == nil)
    }

    @Test func retireUneSeuleFoisLaPropositionQuandLaReunionEstTerminee() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0))
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(9))
        _ = d.echantillon(apps: [], enregistre: false, maintenant: apres(10))
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(39)) == nil)
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(40)) == .retirerProposition)
        #expect(d.echantillon(apps: [], enregistre: false, maintenant: apres(60)) == nil)
    }

    @Test func attendLaDisponibiliteAvantDeProposer() {
        var d = Detecteur()
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(0), peutProposer: false) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(20), peutProposer: false) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(22)) == .proposer(["us.zoom.xos"]))
    }

    @Test func neReproposePasApresUnArretManuelDansLaMemeReunion() {
        var d = Detecteur()
        _ = d.echantillon(apps: ["us.zoom.xos"], enregistre: true, maintenant: apres(0))
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(10)) == nil)
        #expect(d.echantillon(apps: ["us.zoom.xos"], enregistre: false, maintenant: apres(90)) == nil)
    }

}
