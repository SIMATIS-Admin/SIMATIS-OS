import AutisMobileCore
import AVFoundation
import SwiftUI
import UIKit

// La navigation et les contrôles suivent iOS ; la couleur et le papyrus portent l'identité Autis.
enum IdentiteMobile {
    static let action = Color(uiColor: UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 159/255, green: 247/255, blue: 232/255, alpha: 1)
            : UIColor(red: 12/255, green: 55/255, blue: 107/255, alpha: 1)
    })
}

struct VueMobile: View {
    @ObservedObject var modele: ModeleMobile
    @State private var noteASupprimer: NoteMobile?
    @State private var confirmeAbandon = false
    @State private var joueur: AVAudioPlayer?

    var body: some View {
        TabView {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        HStack(alignment: .top, spacing: 12) {
                            Image("SymboleAutis").resizable().scaledToFit().frame(width: 44, height: 44).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Vos mots, simplement.").font(.title2.bold())
                                Text("Dictez en français, relisez puis copiez le texte dans l’application de votre choix.")
                                    .foregroundStyle(.secondary)
                            }
                        }
                        TextEditor(text: $modele.texte)
                            .font(.body).frame(minHeight: 220)
                            .padding(8).scrollContentBackground(.hidden)
                            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                            .overlay { RoundedRectangle(cornerRadius: 12).stroke(Color(uiColor: .separator), lineWidth: 0.5) }
                            .accessibilityLabel("Texte à dicter ou à corriger")
                            .disabled(modele.actif)
                        commandes(dictee: true)
                        HStack {
                            Button {
                                UIPasteboard.general.string = modele.texte
                                modele.message = "Texte copié. Revenez dans votre champ puis choisissez Coller."
                            } label: { Label("Copier", systemImage: "doc.on.doc") }
                            .frame(minHeight: 44)
                            Spacer()
                            ShareLink(item: modele.texte) { Label("Partager", systemImage: "square.and.arrow.up") }
                                .frame(minHeight: 44)
                        }
                        .disabled(modele.texte.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || modele.actif)
                        Button { modele.sauverTexte() } label: { Label("Enregistrer le texte", systemImage: "tray.and.arrow.down") }
                            .frame(minHeight: 44).disabled(modele.texte.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || modele.actif)
                        if let message = modele.message { Text(message).font(.callout).accessibilityAddTraits(.updatesFrequently) }
                        Text("Dictée locale · Jusqu’à 55 secondes par prise. Votre brouillon reste sur cet iPhone.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    .padding(20)
                }
                .background(Color(uiColor: .systemGroupedBackground))
                .navigationTitle("Autis")
            }
            .tabItem { Label("Dictée", systemImage: "mic") }
            NavigationStack {
                List {
                    Section {
                        commandes(dictee: false)
                        Text("Session longue : le microphone continue en arrière-plan. L’écran reste allumé au premier plan ; vous terminez manuellement.")
                            .font(.footnote).foregroundStyle(.secondary)
                        if modele.audioEnAttente {
                            Button("Réessayer la sauvegarde audio") { modele.sauverAudioEnAttente() }.frame(minHeight: 44)
                        }
                    }
                    if let message = modele.message { Section { Text(message).font(.callout) } }
                    if modele.notes.isEmpty {
                        Section { ContentUnavailableView("Vos notes apparaîtront ici", systemImage: "doc.text", description: Text("Enregistrez une dictée ou une note vocale pour la retrouver sur cet iPhone.")) }
                    } else {
                        Section("Sur cet iPhone") {
                            ForEach(modele.notes) { note in
                                NavigationLink {
                                    detail(note)
                                } label: {
                                    Label {
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(note.titre).lineLimit(2)
                                            Text(note.date, format: .dateTime.day().month().year().hour().minute())
                                                .font(.caption).foregroundStyle(.secondary)
                                        }
                                    } icon: { Image(systemName: note.audio ? "waveform" : "doc.text") }
                                }
                                .swipeActions { Button("Supprimer", role: .destructive) { noteASupprimer = note } }
                            }
                        }
                    }
                }
                .navigationTitle("Enregistrements")
            }
            .tabItem { Label("Enregistrements", systemImage: "tray.full") }
        }
        .confirmationDialog("Supprimer cette note de l’iPhone ?", isPresented: Binding(get: { noteASupprimer != nil }, set: { if !$0 { noteASupprimer = nil } }), titleVisibility: .visible) {
            Button("Supprimer", role: .destructive) {
                if let noteASupprimer { modele.supprimer(noteASupprimer) }
                noteASupprimer = nil
            }
            Button("Annuler", role: .cancel) { noteASupprimer = nil }
        }
        .alert("Effacer cet enregistrement ?", isPresented: $confirmeAbandon) {
            // Une interruption du système a pu sauvegarder la session pendant la question.
            Button("Effacer", role: .destructive) { if modele.etat == .noteVocale { modele.annuler() } }
            Button("Continuer l’enregistrement", role: .cancel) {}
        } message: {
            Text("L’enregistrement continue pendant cette question. Une fois effacé, il ne pourra pas être récupéré.")
        }
    }

    @ViewBuilder private func commandes(dictee: Bool) -> some View {
        let ecoute = dictee ? modele.etat == .dictee : modele.etat == .noteVocale
        let occupe = modele.etat == .preparation || modele.etat == .finalisation
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                if occupe { ProgressView() }
                if ecoute, let debut = modele.debut {
                    TimelineView(.periodic(from: .now, by: 1)) { contexte in
                        Text("\(Int(contexte.date.timeIntervalSince(debut))) s").monospacedDigit().foregroundStyle(.secondary)
                    }
                }
                if modele.etat == .finalisation { Text("Finalisation du texte…").foregroundStyle(.secondary) }
            }
            HStack {
                Button {
                    joueur?.stop()
                    if ecoute { modele.arreter() } else { modele.demarrer(dictee: dictee) }
                } label: {
                    Label(ecoute ? (dictee ? "Terminer la dictée" : "Terminer la session") : (dictee ? "Dicter" : "Enregistrer une session"), systemImage: ecoute ? "stop.fill" : "mic.fill")
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(ecoute ? Color.red : IdentiteMobile.action)
                .disabled(occupe || (modele.actif && !ecoute) || modele.audioEnAttente)
                if modele.actif {
                    // Une dictée annulée garde le texte d'avant ; une session, elle, serait perdue.
                    Button("Annuler") { if modele.etat == .noteVocale { confirmeAbandon = true } else { modele.annuler() } }
                        .frame(minHeight: 44)
                        // Sans ce style, toucher la ligne n'importe où dans la liste vaut « Annuler ».
                        .buttonStyle(.borderless)
                }
            }
        }
    }

    private func detail(_ note: NoteMobile) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(note.date, format: .dateTime.day().month().year().hour().minute()).foregroundStyle(.secondary)
                if let url = modele.urlAudio(note) {
                    Button {
                        do {
                            joueur?.stop()
                            try AVAudioSession.sharedInstance().setCategory(.playback)
                            try AVAudioSession.sharedInstance().setActive(true)
                            joueur = try AVAudioPlayer(contentsOf: url)
                            joueur?.play()
                        } catch { modele.message = "La note vocale n’a pas pu être lue." }
                    } label: { Label("Écouter", systemImage: "play.fill").frame(minHeight: 44) }
                    .disabled(modele.actif)
                    Button("Arrêter l’écoute") {
                        joueur?.stop()
                        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                    }.frame(minHeight: 44).disabled(modele.actif)
                    ShareLink(item: url) { Label("Partager l’audio", systemImage: "square.and.arrow.up") }.frame(minHeight: 44)
                } else {
                    Text(note.texte).textSelection(.enabled)
                    ShareLink(item: note.texte) { Label("Partager le texte", systemImage: "square.and.arrow.up") }.frame(minHeight: 44)
                    Button("Copier") { UIPasteboard.general.string = note.texte }.frame(minHeight: 44)
                }
            }.padding(20).frame(maxWidth: .infinity, alignment: .leading)
        }
        .navigationTitle(note.audio ? "Note vocale" : "Texte dicté")
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear {
            joueur?.stop()
            if !modele.actif { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
        }
    }
}
