import Testing
@testable import VisioCore

@Suite struct CommandeVocaleTests {
    @Test(arguments: ["arrête l'enregistrement", "Arrête l'enregistrement.", "stop enregistrement",
                      "ok, fin de l'enregistrement", "stoppe l'enregistrement", "termine l'enregistrement s'il te plaît",
                      "ARRETE ENREGISTREMENT", "Merci à tous, bonne journée. Arrête l'enregistrement",
                      "bon, on arrête l'enregistrement", "arrête d'enregistrer", "arrête l'enregistrement maintenant, merci"])
    func reconnaitLaPhraseDArret(texte: String) {
        #expect(finitParCommandeArret(texte))
    }

    @Test(arguments: ["stop", "on arrête là pour aujourd'hui", "l'enregistrement est lancé",
                      "je voulais parler de l'enregistrement du devis", "", "arrête"])
    func neReagitPasAuxPhrasesOrdinaires(texte: String) {
        #expect(!finitParCommandeArret(texte))
    }

    // Parler de l'enregistrement n'est pas demander son arrêt.
    @Test(arguments: ["à la fin de l'enregistrement je vous envoie le compte rendu", "à la fin de l'enregistrement",
                      "c'est la fin de l'enregistrement", "on fera l'arrêt de l'enregistrement plus tard",
                      "on fera l'arrêt de l'enregistrement", "quand il arrête l'enregistrement",
                      "si on arrête l'enregistrement", "je termine l'enregistrement",
                      "arrête l'enregistrement des factures en double"])
    func neReagitPasQuandOnParleDeLEnregistrement(texte: String) {
        #expect(!finitParCommandeArret(texte))
    }

    @Test func attendUnSilenceAvantDArreter() {
        var suivi = SuiviArretVocal()
        suivi.entendre("merci à tous arrête l'enregistrement", a: 10)
        #expect(!suivi.confirme(a: 10.5))
        #expect(suivi.confirme(a: 10 + SuiviArretVocal.silence))
    }

    @Test func laPhraseQuiContinueAnnuleLArret() {
        var suivi = SuiviArretVocal()
        suivi.entendre("arrête l'enregistrement", a: 10)
        suivi.entendre("arrête l'enregistrement des factures", a: 10.6)
        #expect(!suivi.confirme(a: 60))
    }

    // La reconnaissance répète souvent le même texte, seulement mieux ponctué.
    @Test func unTexteRepeteNeRepoussePasLArret() {
        var suivi = SuiviArretVocal()
        suivi.entendre("arrête l'enregistrement", a: 10)
        suivi.entendre("Arrête l'enregistrement.", a: 11)
        #expect(suivi.confirme(a: 10 + SuiviArretVocal.silence))
    }

    @Test func rienAConfirmerSansCommande() {
        var suivi = SuiviArretVocal()
        #expect(!suivi.confirme(a: 100))
        suivi.entendre("on continue", a: 10)
        #expect(!suivi.confirme(a: 100))
    }
}
