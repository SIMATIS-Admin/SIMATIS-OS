import AppKit
import ApplicationServices
import SwiftUI

struct VueDictaphone: View {
    @ObservedObject var dictee: Dictaphone
    @ObservedObject var modele: Modele

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .top, spacing: 14) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Dictez là où vous écrivez.").font(.title2.weight(.semibold))
                        Text("Placez le curseur dans votre champ, puis utilisez le raccourci. Appuyez à nouveau pour terminer.")
                            .foregroundStyle(AutisIdentite.secondaire)
                    }
                    Spacer(minLength: 0)
                    AutisPapyrus().stroke(AutisIdentite.succes, lineWidth: 1.7)
                        .frame(width: 32, height: 32).accessibilityHidden(true)
                }
                Picker("Raccourci global", selection: $modele.raccourciDictee) {
                    Text("⌃⌥ Espace").tag("espace")
                    Text("⌃⌥ D").tag("d")
                    Text("Désactivé").tag("aucun")
                }
                .disabled(dictee.actif)
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        if dictee.etat == .preparation || dictee.etat == .transcription { ProgressView().controlSize(.small) }
                        Text(statut).font(.headline).accessibilityAddTraits(.updatesFrequently)
                        Spacer()
                        if let debut = dictee.debut {
                            TimelineView(.periodic(from: .now, by: 1)) { contexte in
                                Text("\(Int(contexte.date.timeIntervalSince(debut))) s / 120 s").monospacedDigit()
                            }
                        }
                    }
                    HStack {
                        Button {
                            dictee.basculer(microVisio: modele.enregistre)
                        } label: {
                            Label(dictee.etat == .ecoute ? "Arrêter et transcrire" : "Dicter dans Autis",
                                  systemImage: dictee.etat == .ecoute ? "stop.fill" : "mic.fill")
                                .frame(maxWidth: .infinity, minHeight: 24)
                        }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .tint(dictee.etat == .ecoute ? AutisIdentite.danger : AutisIdentite.action)
                        .disabled(dictee.etat == .preparation || dictee.etat == .transcription || modele.occupe)
                        if dictee.actif { Button("Annuler") { dictee.annuler() }.controlSize(.large) }
                    }
                    Text("Transcription locale sur votre Mac · 2 minutes maximum par dictée.")
                        .font(.caption).foregroundStyle(AutisIdentite.secondaire)
                }
                .padding(18).background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 12))
                if let message = dictee.message {
                    Text(message).font(.callout).textSelection(.enabled)
                        .foregroundStyle(dictee.echec ? AutisIdentite.danger : AutisIdentite.texte)
                        .padding(dictee.echec ? 14 : 0)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(dictee.echec ? AutisIdentite.fondDanger : .clear, in: RoundedRectangle(cornerRadius: 10))
                        .accessibilityAddTraits(.updatesFrequently)
                }
                if !AXIsProcessTrusted() {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Pour insérer le texte dans vos autres applications, autorisez Autis dans Accessibilité. Vous pouvez aussi dicter ici et copier le résultat.")
                            .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                        Button("Ouvrir les réglages d’accessibilité") {
                            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
                        }
                    }
                }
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
                    Text("Votre texte apparaîtra ici après la transcription.")
                        .foregroundStyle(AutisIdentite.secondaire).frame(maxWidth: .infinity, minHeight: 130)
                } else {
                    TextEditor(text: $dictee.texte).font(.body).frame(minHeight: 180)
                        .padding(8).background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 10))
                        .accessibilityLabel("Texte de la dernière dictée")
                }
                Text("Si le champ ou la sélection change pendant la dictée, Autis conserve le texte ici pour éviter de remplacer votre saisie.")
                    .font(.caption).foregroundStyle(AutisIdentite.secondaire)
            }
            .padding(24).frame(maxWidth: 760).frame(maxWidth: .infinity)
        }
    }

    private var statut: String {
        switch dictee.etat {
        case .repos: return dictee.echec ? "Dictée indisponible" : "Prêt à dicter"
        case .preparation: return "Préparation du microphone…"
        case .ecoute: return "Dictée en cours…"
        case .transcription: return "Transcription en cours…"
        }
    }
}
