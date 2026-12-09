import AppKit
import ApplicationServices
import SwiftUI

struct VueDictaphone: View {
    @ObservedObject var dictee: Dictaphone
    @ObservedObject var modele: Modele

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Vos idées, simplement dictées.").font(.system(size: 28, weight: .semibold))
                    Text("Placez le curseur dans une application, puis utilisez le raccourci pour dicter et terminer.")
                        .font(.body).foregroundStyle(AutisIdentite.secondaire)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 10) {
                        RaccourciAutis(valeur: modele.raccourciDictee)
                        Text(modele.raccourciDictee == "aucun" ? "Activez un raccourci dans Réglages." : "pour commencer et terminer")
                            .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                    }
                    .padding(.top, 8)
                }
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 10) {
                        if dictee.etat == .preparation || dictee.etat == .transcription {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: dictee.etat == .ecoute ? "mic.fill" : "mic")
                                .foregroundStyle(dictee.etat == .ecoute ? AutisIdentite.danger : AutisIdentite.action)
                        }
                        Text(dictee.statut).font(.headline).accessibilityAddTraits(.updatesFrequently)
                        Spacer()
                        if let debut = dictee.debut {
                            TimelineView(.periodic(from: .now, by: 1)) { contexte in
                                Text(contexte.date.timeIntervalSince(debut).dureeAutis)
                                    .font(.callout.monospacedDigit())
                            }
                        }
                    }
                    HStack(spacing: 12) {
                        Button { dictee.basculer(microVisio: modele.enregistre) } label: {
                            Label(dictee.etat == .ecoute ? "Terminer la dictée" : "Essayer une dictée ici",
                                  systemImage: dictee.etat == .ecoute ? "stop.fill" : "mic.fill")
                        }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .tint(dictee.etat == .ecoute ? AutisIdentite.danger : AutisIdentite.action)
                        .disabled(dictee.etat == .preparation || dictee.etat == .transcription || modele.occupe)
                        if dictee.actif { Button("Annuler") { dictee.annuler() } }
                    }
                    Text("Sauvegarde dans Mes notes · Transcription sur le Mac mini · 2 minutes par dictée")
                        .font(.caption).foregroundStyle(AutisIdentite.secondaire)
                }
                .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                .background(AutisIdentite.fond, in: RoundedRectangle(cornerRadius: 14))
                if let message = dictee.message {
                    Label(message, systemImage: dictee.echec ? "exclamationmark.triangle" : "checkmark.circle")
                        .font(.callout).textSelection(.enabled)
                        .foregroundStyle(dictee.echec ? AutisIdentite.danger : AutisIdentite.secondaire)
                        .accessibilityAddTraits(.updatesFrequently)
                }
                if !AXIsProcessTrusted() {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: "keyboard")
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Autorisez l’insertion dans vos applications.").font(.callout.weight(.medium))
                            Text("Activez Autis dans Accessibilité. Vous pouvez déjà dicter ici et copier le texte.")
                                .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                            Button("Voir les autorisations") { modele.onglet = "reglages" }
                        }
                    }
                }
                Divider()
                HStack {
                    Text("Dernière dictée").font(.headline)
                    Spacer()
                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(dictee.texte, forType: .string)
                        dictee.message = "Texte copié. Collez-le dans votre champ."
                    } label: { Label("Copier", systemImage: "doc.on.doc") }
                    .disabled(dictee.texte.isEmpty)
                }
                if dictee.texte.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Tout commence par votre voix.").font(.body.weight(.medium))
                        Text("Essayez une dictée : son texte apparaîtra ici et dans Mes notes, prêt à être relu ou copié.")
                            .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                    }
                    .frame(maxWidth: .infinity, minHeight: 100, alignment: .leading)
                } else {
                    Text(dictee.texte).font(.body).textSelection(.enabled)
                        .frame(maxWidth: .infinity, minHeight: 100, alignment: .topLeading)
                }
                if let note = dictee.noteID {
                    Button { modele.ouvrirNote(note) } label: {
                        Label("Relire et envoyer au second cerveau", systemImage: "doc.text")
                    }
                    .buttonStyle(.borderedProminent).controlSize(.large).disabled(dictee.actif)
                }
                Text("Si le champ ou la sélection change, le texte reste disponible ici pour préserver votre saisie.")
                    .font(.caption).foregroundStyle(AutisIdentite.secondaire)
            }
            .frame(maxWidth: 680).padding(28).frame(maxWidth: .infinity)
        }
    }
}

struct RaccourciAutis: View {
    let valeur: String
    var body: some View {
        Text(valeur == "d" ? "⌃ ⌥ D" : valeur == "aucun" ? "Désactivé" : "⌃ ⌥ Espace")
            .font(.callout.weight(.medium))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 6))
            .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(AutisIdentite.bordure) }
            .accessibilityLabel(valeur == "aucun" ? "Raccourci désactivé" : "Contrôle, Option, \(valeur == "d" ? "D" : "Espace")")
    }
}

struct VueReglages: View {
    @ObservedObject var modele: Modele
    @ObservedObject var dictee: Dictaphone

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("À votre façon.").font(.title2.weight(.semibold))
                VStack(alignment: .leading, spacing: 10) {
                    Text("Raccourci de dictée").font(.headline)
                    Picker("Raccourci global", selection: $modele.raccourciDictee) {
                        Text("⌃⌥ Espace").tag("espace")
                        Text("⌃⌥ D").tag("d")
                        Text("Désactivé").tag("aucun")
                    }
                    .disabled(dictee.actif)
                    Text("Appuyez une fois pour dicter, puis à nouveau pour terminer. Le raccourci fonctionne aussi quand la fenêtre est fermée.")
                        .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                }
                Divider()
                VStack(alignment: .leading, spacing: 12) {
                    Text("Autorisations du Mac").font(.headline)
                    Text("L’accessibilité permet d’insérer le texte à l’emplacement du curseur. Le microphone est nécessaire pour enregistrer votre voix.")
                        .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                    Button("Ouvrir Accessibilité") { ouvrir("Privacy_Accessibility") }
                    Button("Ouvrir Microphone") { ouvrir("Privacy_Microphone") }
                }
                Divider()
                Label("Vos notes sont communes au Mac et au téléphone. La transcription et l’envoi au second cerveau passent par le Mac mini.", systemImage: "desktopcomputer")
                    .font(.callout).foregroundStyle(AutisIdentite.secondaire)
            }
            .frame(maxWidth: 680, alignment: .leading).padding(28).frame(maxWidth: .infinity)
        }
    }

    private func ouvrir(_ panneau: String) {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(panneau)") else { return }
        NSWorkspace.shared.open(url)
    }
}

extension Dictaphone {
    var statut: String {
        switch etat {
        case .repos: return echec ? "Dictée indisponible" : "Prêt à dicter"
        case .preparation: return "Préparation du micro…"
        case .ecoute: return "À votre écoute"
        case .transcription: return "Transcription en cours…"
        }
    }
}

extension TimeInterval {
    var dureeAutis: String {
        let secondes = max(0, Int(self))
        return String(format: "%02d:%02d", secondes / 60, secondes % 60)
    }
}
