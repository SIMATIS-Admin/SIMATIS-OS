import AppKit
import SwiftUI
import VisioCore

struct VueAppli: View {
    @ObservedObject var modele: Modele

    var body: some View {
        HStack(spacing: 0) {
            navigation
            Divider()
            VStack(spacing: 0) {
                // Une visio en cours reste à portée de main, quelle que soit la rubrique.
                if modele.navigation.rubrique == .enregistrements || modele.enregistre {
                    BandeauVisio(modele: modele)
                    Divider()
                }
                ZStack {
                    // Le carnet reste vivant derrière les réglages : la saisie et la conversation sont conservées.
                    VueCarnet(pont: modele.pont)
                        .opacity(modele.navigation.carnetVisible ? 1 : 0)
                        .allowsHitTesting(modele.navigation.carnetVisible)
                        .accessibilityHidden(!modele.navigation.carnetVisible)
                    if !modele.navigation.carnetVisible { VueReglages(modele: modele) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .foregroundStyle(AutisIdentite.texte)
        .background(AutisIdentite.surface)
        .tint(AutisIdentite.action)
        .buttonStyle(BoutonAutis())
        .frame(minWidth: AutisIdentite.tailleMin.width, minHeight: AutisIdentite.tailleMin.height)
    }

    private var navigation: some View {
        VStack(spacing: 6) {
            AutisPapyrus().stroke(AutisIdentite.action, lineWidth: 1.7)
                .frame(width: 27, height: 27).accessibilityHidden(true)
                .padding(.top, 16).padding(.bottom, 18)
            rubrique(.enregistrements, "Enregistrements", icone: "mic")
            rubrique(.scribe, "Le scribe", icone: "text.bubble")
            rubrique(.classeur, "Classeur", icone: "folder")
            Spacer(minLength: 24)
            destination("Réglages", icone: "slider.horizontal.3", active: modele.navigation.dansLesReglages) {
                modele.ouvrirReglages()
            }
            Button { NSWorkspace.shared.open(modele.adresseCockpit) } label: {
                etiquette("OS", icone: "arrow.up.right.square", active: false)
            }
            .buttonStyle(.plain).foregroundStyle(AutisIdentite.secondaire)
            .help("Ouvrir SIMATIS OS dans le navigateur").accessibilityLabel("Ouvrir SIMATIS OS")
        }
        .padding(.horizontal, 6).padding(.bottom, 10)
        .frame(width: AutisIdentite.largeurNavigation).frame(maxHeight: .infinity)
        .background(AutisIdentite.fond)
    }

    private func rubrique(_ r: RubriqueAutis, _ titre: String, icone: String) -> some View {
        destination(titre, icone: icone, active: modele.navigation.rubrique == r) { modele.aller(r) }
    }

    private func destination(_ titre: String, icone: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { etiquette(titre, icone: icone, active: active) }
            .buttonStyle(.plain)
            .help(titre).accessibilityLabel(titre)
            .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func etiquette(_ titre: String, icone: String, active: Bool) -> some View {
        VStack(spacing: 4) {
            Image(systemName: icone).font(.system(size: 18)).frame(height: 22)
            Text(titre).font(AutisIdentite.legende.weight(active ? .semibold : .regular)).lineLimit(1)
        }
        .frame(maxWidth: .infinity, minHeight: 54)
        .background(active ? AutisIdentite.action.opacity(0.09) : .clear, in: RoundedRectangle(cornerRadius: 8))
        .contentShape(Rectangle())
    }
}
