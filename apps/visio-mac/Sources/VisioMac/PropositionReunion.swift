import AppKit
import SwiftUI

// Ce panneau reste visible sans prendre le focus de la réunion ; il n'a pas de délai d'expiration.
@MainActor
final class PropositionReunion {
    private let panneau: PanneauPropositionReunion

    init(modele: Modele) {
        panneau = PanneauPropositionReunion(contentRect: NSRect(x: 0, y: 0, width: 420, height: 184),
                                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panneau.contentView = NSHostingView(rootView: VuePropositionReunion(modele: modele))
        panneau.isOpaque = false
        panneau.backgroundColor = .clear
        panneau.hasShadow = true
        panneau.level = .floating
        panneau.hidesOnDeactivate = false
        panneau.becomesKeyOnlyIfNeeded = true
        panneau.isMovableByWindowBackground = true
        panneau.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panneau.isReleasedWhenClosed = false
    }

    func afficher(_ visible: Bool) {
        guard visible else { panneau.orderOut(nil); return }
        guard !panneau.isVisible else { return }
        let ecran = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let cadre = ecran?.visibleFrame {
            panneau.setFrameOrigin(NSPoint(x: cadre.maxX - panneau.frame.width - 20,
                                           y: cadre.maxY - panneau.frame.height - 20))
        }
        panneau.orderFrontRegardless()
    }
}

private final class PanneauPropositionReunion: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

struct VuePropositionReunion: View {
    @ObservedObject var modele: Modele

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 14) {
                Image(nsImage: AutisIdentite.image("autis-icone-macos") ?? NSApp.applicationIconImage)
                    .resizable().renderingMode(.original).scaledToFit()
                    .frame(width: 52, height: 52).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Autis").font(.callout.weight(.semibold)).foregroundStyle(.secondary)
                    Text("Réunion détectée").font(.headline)
                    Text("Souhaitez-vous enregistrer cette réunion ?")
                        .font(.callout).fixedSize(horizontal: false, vertical: true)
                }
            }
            HStack(spacing: 12) {
                Spacer()
                Button("Ignorer") { modele.ignorerReunion() }
                    .buttonStyle(.bordered).keyboardShortcut(.cancelAction)
                Button("Enregistrer la réunion") { modele.accepterReunion() }
                    .buttonStyle(.borderedProminent).tint(AutisIdentite.marine)
                    .disabled(modele.occupe || modele.enregistre || modele.captureCarnet || modele.dictee.actif)
            }
            .controlSize(.large)
        }
        .padding(20).frame(width: 420, height: 184)
        .background(Color(nsColor: .windowBackgroundColor), in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.primary.opacity(0.12), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Autis, proposition d’enregistrement")
    }
}
