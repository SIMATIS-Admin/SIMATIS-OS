import Foundation
import Testing
@testable import VisioCore

struct EnregistrementsTests {
    private func visio(_ id: String, _ statut: String, relecture: String? = nil, resume: Bool = false) -> EnregistrementResume {
        EnregistrementResume(id: id, rdvId: "", titre: "Visio fictive \(id)", debutAt: .distantPast,
                             finAt: nil, statut: statut, aResume: resume, relecture: relecture)
    }

    @Test func separeCeQuiAttendEncoreDeCeQuiEstDansLeCarnet() {
        let liste = [visio("a", "en_cours"), visio("b", "clos"), visio("c", "erreur"),
                     visio("d", "transcrit"), visio("e", "transcrit", relecture: "attente"),
                     visio("f", "transcrit", relecture: "echec", resume: true),
                     visio("g", "transcrit", relecture: "corrige"), visio("h", "transcrit", relecture: "manuelle")]
        #expect(liste.filter(\.dansLeCarnet).map(\.id) == ["d", "g", "h"])
        // Celles-là n'arriveront pas d'elles-mêmes : les dire « en préparation » ferait attendre pour rien.
        #expect(liste.filter(\.aVerifier).map(\.id) == ["c", "f"])
    }

    @Test func ditCeQuiManquePlutotQuUnEtatRassurant() {
        #expect(visio("a", "transcrit", relecture: "attente").etat == "Relecture en cours")
        #expect(visio("b", "transcrit", relecture: "echec", resume: true).etat == "Relecture à reprendre")
        #expect(visio("c", "transcrit", relecture: "corrige", resume: true).etat == "Résumé prêt")
        #expect(visio("d", "clos").etat == "Transcription en cours")
    }
}
