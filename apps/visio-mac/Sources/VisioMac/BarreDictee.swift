import AppKit
import SwiftUI

// Une fenêtre non activante conserve le curseur et la sélection de l’application cible.
@MainActor
final class BarreDictee {
    private let panneau: PanneauDictee

    init(dictee: Dictaphone) {
        panneau = PanneauDictee(contentRect: NSRect(x: 0, y: 0, width: 320, height: 56),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panneau.contentView = NSHostingView(rootView: VueBarreDictee(dictee: dictee))
        panneau.isOpaque = false
        panneau.backgroundColor = .clear
        panneau.hasShadow = true
        panneau.level = .floating
        panneau.hidesOnDeactivate = false
        panneau.isMovableByWindowBackground = true
        panneau.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panneau.isReleasedWhenClosed = false
    }

    func afficher(_ visible: Bool) {
        guard visible else { panneau.orderOut(nil); return }
        if !panneau.isVisible {
            // La barre apparaît sur l’écran où se trouve le pointeur, y compris avec plusieurs écrans.
            let ecran = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
            if let cadre = ecran?.visibleFrame {
                panneau.setFrameOrigin(NSPoint(x: cadre.midX - panneau.frame.width / 2, y: cadre.minY + 24))
            }
            panneau.orderFrontRegardless()
        }
    }
}

private final class PanneauDictee: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

struct VueBarreDictee: View {
    @ObservedObject var dictee: Dictaphone

    var body: some View {
        HStack(spacing: 12) {
            if dictee.etat == .preparation || dictee.etat == .transcription {
                ProgressView().controlSize(.small).tint(.white)
            } else {
                Image(systemName: "mic.fill").foregroundStyle(AutisIdentite.menthe)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(dictee.statut).font(.callout.weight(.medium))
                if let debut = dictee.debut {
                    TimelineView(.periodic(from: .now, by: 1)) { contexte in
                        Text(contexte.date.timeIntervalSince(debut).dureeAutis + " / 02:00")
                            .font(.caption.monospacedDigit()).foregroundStyle(.white.opacity(0.8))
                    }
                }
            }
            Spacer(minLength: 0)
            if dictee.etat == .ecoute {
                Button { dictee.arreter() } label: {
                    Image(systemName: "stop.fill").frame(width: 28, height: 28)
                }
                .buttonStyle(.plain).help("Terminer et transcrire")
                .accessibilityLabel("Terminer et transcrire")
            }
            Button { dictee.annuler() } label: {
                Image(systemName: "xmark").frame(width: 28, height: 28)
            }
            .buttonStyle(.plain).help("Annuler la dictée").accessibilityLabel("Annuler la dictée")
        }
        .foregroundStyle(.white).padding(.horizontal, 16)
        .frame(width: 320, height: 56)
        .background(AutisIdentite.marine, in: RoundedRectangle(cornerRadius: 16))
        .environment(\.colorScheme, .dark)
    }
}
