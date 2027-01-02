import Foundation
import Testing
@testable import VisioCore

@Suite struct CarnetTests {
    @Test func ecritLesOrdresQueLeCarnetAttend() {
        func js(_ detail: String) -> String {
            "window.dispatchEvent(new CustomEvent('autis-appli',{detail:\(detail)}))"
        }
        #expect(OrdreCarnet.rubrique(.scribe).javascript == js(#"{"ordre":"rubrique","valeur":"scribe"}"#))
        #expect(OrdreCarnet.parler.javascript == js(#"{"ordre":"parler"}"#))
        #expect(OrdreCarnet.taire.javascript == js(#"{"ordre":"taire"}"#))
        #expect(OrdreCarnet.visio(true).javascript == js(#"{"ordre":"visio","valeur":true}"#))
    }

    @Test func suitLesDeplacementsDuCarnet() {
        var n = NavigationAutis()
        #expect(n.rubrique == .enregistrements && n.carnetVisible)
        n.recu("classeur")
        #expect(n.rubrique == .classeur)
        n.recu("ailleurs")
        #expect(n.rubrique == .classeur)
        n.recu("reglages")
        #expect(n.rubrique == nil && n.dansLesReglages && n.carnetVisible)
        n.recu("scribe")
        #expect(n.rubrique == .scribe && !n.dansLesReglages)
    }

    // Le carnet vit derrière les réglages du Mac : ce qui s'y passe ne doit pas les refermer.
    @Test func gardeLesReglagesDuMacOuverts() {
        var n = NavigationAutis()
        n.ouvrirReglagesMac()
        #expect(n.rubrique == nil && n.dansLesReglages && !n.carnetVisible)
        n.recu("classeur")
        #expect(!n.carnetVisible)
        n.ouvrirReglagesCarnet()
        #expect(n.dansLesReglages && n.carnetVisible)
        n.recu("classeur")
        #expect(n.rubrique == .classeur)
        n.ouvrirReglagesMac()
        n.aller(.scribe)
        #expect(n.rubrique == .scribe && n.carnetVisible)
    }

    @Test func ouvreLeCarnetSansSesPropresRubriques() {
        let os = OsClient(base: URL(string: "https://os.exemple.test")!, instance: "simatis")
        #expect(os.adresseCarnet.absoluteString
            == "https://os.exemple.test/autis/?cadre=mac&reglages=appli&rubriques=appli")
    }

    // Un raccourci pressé hors connexion n'ouvre pas le micro des minutes plus tard.
    @Test func neRetientLaDemandeQuUnInstant() {
        let debut = Date(timeIntervalSince1970: 1_000)
        var d = DemandeScribe()
        let sansDemande = d.prendre(debut)
        d.demander(debut)
        let aTemps = d.prendre(debut.addingTimeInterval(9))
        let deuxFois = d.prendre(debut.addingTimeInterval(9))
        d.demander(debut)
        let tropTard = d.prendre(debut.addingTimeInterval(11))
        let ensuite = d.prendre(debut)
        #expect([sansDemande, aTemps, deuxFois, tropTard, ensuite] == [false, true, false, false, false])
    }

    // Une fenêtre fermée entre-temps ne laisse pas le micro s'ouvrir derrière elle.
    @Test func oublieLaDemandeAnnulee() {
        var d = DemandeScribe()
        d.demander(Date(timeIntervalSince1970: 1_000))
        d.annuler()
        let apres = d.prendre(Date(timeIntervalSince1970: 1_001))
        #expect(!apres)
    }
}
