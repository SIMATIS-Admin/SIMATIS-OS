import AppKit
import AVFoundation
import SwiftUI

struct VueReglages: View {
    @ObservedObject var modele: Modele
    @State private var microAutorise = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                EntetePageAutis(titre: "Réglages", sousTitre: "Raccourci du scribe, micro du Mac, voix et relecture.")
                VStack(alignment: .leading, spacing: 10) {
                    Text("Parler au scribe").font(.headline)
                    Picker("Raccourci", selection: $modele.raccourciScribe) {
                        Text("⌃⌥ Espace").tag("espace")
                        Text("⌃⌥ D").tag("d")
                        Text("Désactivé").tag("aucun")
                    }
                    .frame(maxWidth: 320)
                    Text("Depuis n’importe quelle application, il ouvre Autis et le scribe vous écoute. Un second appui envoie votre question, ou lui coupe la parole.")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    if modele.raccourciRefuse {
                        Label("Ce raccourci est déjà pris par une autre application. Choisissez-en un autre.", systemImage: "exclamationmark.triangle")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.danger)
                    }
                }
                Divider()
                HStack(spacing: 12) {
                    Image(systemName: microAutorise ? "checkmark.circle.fill" : "exclamationmark.triangle")
                        .foregroundStyle(microAutorise ? AutisIdentite.action : AutisIdentite.danger).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Microphone · \(microAutorise ? "autorisé" : "à autoriser")").font(.headline)
                        Text("Pour enregistrer et pour parler au scribe.")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    }
                    Spacer()
                    Button(microAutorise ? "Ouvrir" : "Autoriser", action: reglerMicro)
                        .accessibilityLabel(microAutorise ? "Ouvrir l’autorisation du microphone" : "Autoriser le microphone")
                }
                Divider()
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Scribe et relecture").font(.headline)
                        Text("Choisir la voix du scribe et l’IA qui relit vos textes, sur tous vos appareils.")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    }
                    Spacer()
                    Button("Ouvrir") { modele.ouvrirReglagesCarnet() }
                        .accessibilityLabel("Ouvrir les réglages du scribe et de la relecture")
                }
            }
            .frame(maxWidth: 680, alignment: .leading).padding(32).frame(maxWidth: .infinity)
        }
        .background(AutisIdentite.surface)
        .task {
            // L'autorisation se donne dans une autre application : la relire tant que l'écran est ouvert.
            while !Task.isCancelled {
                microAutorise = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    private func reglerMicro() {
        // Autis n'apparaît dans les Réglages du Mac qu'après une première demande.
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            Task { _ = await AVCaptureDevice.requestAccess(for: .audio) }
        } else if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
            NSWorkspace.shared.open(url)
        }
    }
}
