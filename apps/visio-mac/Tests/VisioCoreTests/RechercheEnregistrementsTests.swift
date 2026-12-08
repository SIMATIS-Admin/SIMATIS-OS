import Foundation
import Testing
@testable import VisioCore

struct RechercheEnregistrementsTests {
    private var liste: [EnregistrementResume] {
        ["Réunion de préparation", "Atelier produit", "Réunion de suivi"].enumerated().map { rang, titre in
            EnregistrementResume(id: "\(rang)", rdvId: "", titre: titre, debutAt: .distantPast,
                                 finAt: nil, statut: "clos", aResume: false)
        }
    }

    @Test func rechercheSansAccentNiCasseEtConserveLOrdre() {
        #expect(rechercherEnregistrements(liste, texte: "REUNION").map(\.id) == ["0", "2"])
    }

    @Test func rechercheVideOuEspacesRendTouteLaListe() {
        #expect(rechercherEnregistrements(liste, texte: "") == liste)
        #expect(rechercherEnregistrements(liste, texte: "  \n") == liste)
        #expect(rechercherEnregistrements(liste, texte: " produit ").map(\.id) == ["1"])
    }

    @Test func rechercheSansResultatNeRetombePasSurTousLesEnregistrements() {
        #expect(rechercherEnregistrements(liste, texte: "introuvable").isEmpty)
    }
}
