import AppKit
import AVFoundation
import SwiftUI
import VisioCore

struct VueDictaphone: View {
    @ObservedObject var dictee: Dictaphone
    @ObservedObject var modele: Modele
    @State private var insertionAutorisee = AutorisationInsertion.accordee

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 16) {
                    EntetePageAutis(titre: "Dictée dans les apps", sousTitre: "Placez le curseur dans une application, puis utilisez le raccourci pour dicter et terminer.")
                    HStack(spacing: 10) {
                        RaccourciAutis(valeur: modele.raccourciDictee)
                        Text(modele.raccourciDictee == "aucun" ? "Activez un raccourci dans Réglages." : "pour commencer et terminer")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    }
                    .padding(.top, 8)
                }
                if !insertionAutorisee {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: "exclamationmark.triangle").foregroundStyle(AutisIdentite.danger)
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Autis ne peut pas encore écrire dans vos applications.").font(AutisIdentite.corps.weight(.medium))
                            Text("Autorisez-le, puis cochez Autis dans Accessibilité. En attendant, vos dictées arrivent ici et se copient.")
                                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                            Button("Autoriser Autis") { AutorisationInsertion.demander() }
                                .buttonStyle(BoutonAutis())
                        }
                    }
                    .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                    .background(AutisIdentite.fond, in: RoundedRectangle(cornerRadius: 12))
                }
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 10) {
                        if dictee.etat == .preparation || dictee.etat == .transcription {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: dictee.etat == .ecoute ? "mic.fill" : "mic")
                                .foregroundStyle(dictee.etat == .ecoute ? AutisIdentite.danger : AutisIdentite.action)
                        }
                        Text(dictee.etat == .repos && !dictee.echec && !insertionAutorisee ? "Prêt à dicter ici seulement" : dictee.statut)
                            .font(.headline).accessibilityAddTraits(.updatesFrequently)
                        Spacer()
                        if let debut = dictee.debut {
                            TimelineView(.periodic(from: .now, by: 1)) { contexte in
                                Text(contexte.date.timeIntervalSince(debut).dureeAutis)
                                    .font(AutisIdentite.detail.monospacedDigit())
                            }
                        }
                    }
                    HStack(spacing: 12) {
                        Button { dictee.basculer(microVisio: modele.enregistre) } label: {
                            Label(dictee.etat == .ecoute ? "Terminer la dictée" : "Essayer une dictée ici",
                                  systemImage: dictee.etat == .ecoute ? "stop.fill" : "mic.fill")
                        }
                        .buttonStyle(BoutonAutis(principal: true, destructif: dictee.etat == .ecoute))
                        .disabled(dictee.etat == .preparation || dictee.etat == .transcription || modele.occupe || modele.captureCarnet)
                        if dictee.actif { Button("Annuler") { dictee.annuler() } }
                    }
                    Text("Sauvegarde dans Mes notes · Transcription sur le Mac mini · 2 minutes par dictée")
                        .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
                }
                .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                .background(AutisIdentite.fond, in: RoundedRectangle(cornerRadius: 12))
                if let message = dictee.message {
                    Label(message, systemImage: dictee.echec ? "exclamationmark.triangle" : "checkmark.circle")
                        .font(AutisIdentite.detail).textSelection(.enabled)
                        .foregroundStyle(dictee.echec ? AutisIdentite.danger : AutisIdentite.secondaire)
                        .accessibilityAddTraits(.updatesFrequently)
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
                        Text("Tout commence par votre voix.").font(AutisIdentite.corps.weight(.medium))
                        Text("Essayez une dictée : son texte apparaîtra ici et dans Mes notes, prêt à être relu ou copié.")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    }
                    .frame(maxWidth: .infinity, minHeight: 100, alignment: .leading)
                } else {
                    Text(dictee.texte).font(AutisIdentite.corps).textSelection(.enabled)
                        .frame(maxWidth: .infinity, minHeight: 100, alignment: .topLeading)
                }
                if let note = dictee.noteID {
                    Button { modele.ouvrirNote(note) } label: {
                        Label("Relire et envoyer au second cerveau", systemImage: "doc.text")
                    }
                    .buttonStyle(BoutonAutis()).disabled(dictee.actif)
                }
                Text("Si le champ ou la sélection change, le texte reste disponible ici pour préserver votre saisie.")
                    .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
            }
            .frame(maxWidth: 680).padding(32).frame(maxWidth: .infinity)
        }
        .suivreAutorisations { insertionAutorisee = AutorisationInsertion.accordee }
    }
}

private extension View {
    // L'autorisation se donne dans une autre application : la relire tant que l'écran est ouvert.
    func suivreAutorisations(_ relire: @escaping @MainActor () -> Void) -> some View {
        task {
            while !Task.isCancelled {
                relire()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }
}

struct RaccourciAutis: View {
    let valeur: String
    var body: some View {
        Text(valeur == "d" ? "⌃ ⌥ D" : valeur == "aucun" ? "Désactivé" : "⌃ ⌥ Espace")
            .font(AutisIdentite.detail.weight(.medium))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 6))
            .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(AutisIdentite.bordure) }
            .accessibilityLabel(valeur == "aucun" ? "Raccourci désactivé" : "Contrôle, Option, \(valeur == "d" ? "D" : "Espace")")
    }
}

struct VueReglages: View {
    @ObservedObject var modele: Modele
    @ObservedObject var dictee: Dictaphone
    @State private var insertionAutorisee = AutorisationInsertion.accordee
    @State private var microAutorise = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                EntetePageAutis(titre: "Réglages", sousTitre: "Dictée, autorisations du Mac et relecture.")
                VStack(alignment: .leading, spacing: 10) {
                    Text("Raccourci de dictée").font(.headline)
                    Picker("Raccourci global", selection: $modele.raccourciDictee) {
                        Text("⌃⌥ Espace").tag("espace")
                        Text("⌃⌥ D").tag("d")
                        Text("Désactivé").tag("aucun")
                    }
                    .disabled(dictee.actif)
                    Text("Appuyez une fois pour dicter, puis à nouveau pour terminer. Le raccourci fonctionne aussi quand la fenêtre est fermée.")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                }
                Divider()
                VStack(alignment: .leading, spacing: 12) {
                    Text("Autorisations du Mac").font(.headline)
                    autorisation("Accessibilité", "Écrire le texte à l’emplacement du curseur.", accordee: insertionAutorisee) {
                        insertionAutorisee ? ouvrir("Privacy_Accessibility") : AutorisationInsertion.demander()
                    }
                    autorisation("Microphone", "Enregistrer votre voix.", accordee: microAutorise) {
                        // Autis n'apparaît dans les Réglages du Mac qu'après une première demande.
                        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
                            Task { _ = await AVCaptureDevice.requestAccess(for: .audio) }
                        } else { ouvrir("Privacy_Microphone") }
                    }
                }
                Divider()
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Relecture IA").font(.headline)
                        Text("Choisir l’IA qui relit vos textes, sur tous vos appareils.")
                            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    }
                    Spacer()
                    Button("Ouvrir") { modele.ouvrirReglagesRelecture() }
                        .accessibilityLabel("Ouvrir les réglages de la relecture IA")
                }
                Divider()
                Label("Vos notes sont communes au Mac et au téléphone. La transcription et l’envoi au second cerveau passent par le Mac mini.", systemImage: "desktopcomputer")
                    .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            }
            .frame(maxWidth: 680, alignment: .leading).padding(32).frame(maxWidth: .infinity)
        }
        .suivreAutorisations {
            insertionAutorisee = AutorisationInsertion.accordee
            microAutorise = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        }
    }

    private func autorisation(_ nom: String, _ role: String, accordee: Bool, action: @escaping () -> Void) -> some View {
        HStack(spacing: 12) {
            Image(systemName: accordee ? "checkmark.circle.fill" : "exclamationmark.triangle")
                .foregroundStyle(accordee ? AutisIdentite.action : AutisIdentite.danger).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(nom) · \(accordee ? "autorisé" : "à autoriser")").font(AutisIdentite.corps.weight(.medium))
                Text(role).font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            }
            Spacer()
            Button(accordee ? "Ouvrir" : "Autoriser", action: action)
                .accessibilityLabel("\(accordee ? "Ouvrir" : "Autoriser") \(nom)")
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
        chrono(Int(self))
    }
}
