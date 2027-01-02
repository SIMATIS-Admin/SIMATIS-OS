import SwiftUI
import VisioCore

@MainActor
final class EtatVisio: ObservableObject {
    /// Nil tant que rien n'est choisi : le rendez-vous du moment est alors proposé.
    @Published var rendezVousChoisi: String?
    @Published var enPreparation = false
    @Published var ouverts: Set<String> = []
    @Published var aSupprimer: EnregistrementResume?
}

// Une visio s'enregistre ici, avec le son du Mac ; le carnet dessous n'entend que le micro. Une fois
// relue, elle rejoint la liste du carnet avec les autres enregistrements.
struct BandeauVisio: View {
    @ObservedObject var modele: Modele
    // ObservableObject évite de dépendre du plugin de macros de Xcode.
    @StateObject private var etat = EtatVisio()

    var body: some View {
        // Chaque avis porte sa marge : l'alerte du micro, toujours présente, n'occupe rien quand elle se tait.
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                if modele.enregistre { enCours } else { auRepos }
            }
            .frame(minHeight: 44)
            // En pause ou pendant le dernier envoi, plus rien n'est capté : le silence est normal.
            if modele.enregistre, !modele.enPause, !modele.occupe { AlerteMicro(jauge: modele.jauge) }
            if let message = modele.message { alerte(message) }
            if modele.enAttente > 0 {
                Label(modele.enAttente == 1
                    ? "1 morceau en attente d’envoi à l’OS, conservé sur ce Mac."
                    : "\(modele.enAttente) morceaux en attente d’envoi à l’OS, conservés sur ce Mac.",
                      systemImage: "icloud.and.arrow.up")
                    .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                    .padding(.top, 10)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AutisIdentite.fond)
        .confirmationDialog(
            "Supprimer « \(etat.aSupprimer?.titre ?? "") » ?",
            isPresented: Binding(get: { etat.aSupprimer != nil }, set: { if !$0 { etat.aSupprimer = nil } }),
            titleVisibility: .visible
        ) {
            Button("Supprimer", role: .destructive) {
                if let e = etat.aSupprimer { modele.supprimer(e) }
                etat.aSupprimer = nil
            }
            Button("Annuler", role: .cancel) { etat.aSupprimer = nil }
        } message: {
            Text("Son texte et son résumé seront perdus.")
        }
    }

    @ViewBuilder private var auRepos: some View {
        Label("Visio", systemImage: "video").font(AutisIdentite.corps.weight(.semibold))
        Picker("Pour le rendez-vous", selection: Binding(get: { choisi }, set: { etat.rendezVousChoisi = $0 })) {
            Text("Enregistrement libre").tag("")
            ForEach(modele.proches.prefix(8), id: \.id) { r in
                Text("\(heure(r.debut))  \(r.titre)").tag(r.id)
            }
        }
        .labelsHidden().controlSize(.large).frame(maxWidth: 320)
        Spacer(minLength: 0)
        enPreparation
        Button {
            let rdv = modele.proches.first { $0.id == choisi }
            etat.rendezVousChoisi = nil
            modele.demarrer(rendezVousId: rdv?.id, titre: rdv?.titre ?? "Enregistrement libre")
        } label: {
            HStack(spacing: 8) {
                if modele.occupe { ProgressView().controlSize(.small) }
                Label("Enregistrer la visio", systemImage: "record.circle")
            }
        }
        .disabled(modele.occupe || modele.captureCarnet)
        .help(modele.captureCarnet
            ? "Terminez d’abord l’enregistrement en cours dans le carnet."
            : "Enregistre votre micro et le son du Mac")
    }

    @ViewBuilder private var enCours: some View {
        if let chrono = modele.chrono {
            TimelineView(.periodic(from: .now, by: 1)) { contexte in
                Label(chrono.secondes(contexte.date).dureeAutis, systemImage: chrono.enPause ? "pause.circle.fill" : "record.circle.fill")
                    .font(AutisIdentite.corps.weight(.semibold).monospacedDigit())
                    .foregroundStyle(chrono.enPause ? AutisIdentite.secondaire : AutisIdentite.danger)
                    .accessibilityLabel(chrono.enPause ? "Visio en pause" : "Visio en cours d’enregistrement")
            }
        }
        Text(modele.enCours ?? "").font(AutisIdentite.detail).lineLimit(1).truncationMode(.tail)
            .help(modele.enCours ?? "")
        Spacer(minLength: 0)
        NiveauxVisio(jauge: modele.jauge)
        Button { modele.enPause ? modele.reprendre() : modele.pause() } label: {
            Label(modele.enPause ? "Reprendre" : "Pause", systemImage: modele.enPause ? "play.fill" : "pause.fill")
        }
        .disabled(modele.occupe)
        Button { modele.arreter() } label: {
            HStack(spacing: 8) {
                if modele.occupe { ProgressView().controlSize(.small) }
                Label("Terminer la visio", systemImage: "stop.fill")
            }
        }
        .buttonStyle(BoutonAutis(principal: true, destructif: true)).disabled(modele.occupe)
    }

    private func alerte(_ texte: String) -> some View {
        Label(texte, systemImage: "exclamationmark.triangle")
            .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.danger)
            .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            .padding(.top, 10)
    }

    private var choisi: String { etat.rendezVousChoisi ?? modele.rendezVousActuel?.id ?? "" }

    // Ce que le carnet ne montre pas : le reste est dans sa liste, et s'y cherche.
    private var aVerifier: [EnregistrementResume] { modele.enregistrements.filter(\.aVerifier) }
    private var aVenir: [EnregistrementResume] { modele.enregistrements.filter { !$0.dansLeCarnet && !$0.aVerifier } }

    @ViewBuilder private var enPreparation: some View {
        let verifier = aVerifier, venir = aVenir
        if !verifier.isEmpty || !venir.isEmpty {
            Button { etat.enPreparation = true } label: {
                // Ce qui demande un geste passe devant ce qui arrivera seul.
                if verifier.isEmpty {
                    Label(venir.count == 1 ? "1 visio en préparation" : "\(venir.count) visios en préparation", systemImage: "clock")
                } else {
                    Label(verifier.count == 1 ? "1 visio à vérifier" : "\(verifier.count) visios à vérifier", systemImage: "exclamationmark.triangle")
                }
            }
            .help("Visios absentes de la liste")
            .popover(isPresented: $etat.enPreparation, arrowEdge: .bottom) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if !verifier.isEmpty {
                            groupe("Visios à vérifier", "Leur transcription ou leur relecture a échoué : elles n’iront pas seules dans vos enregistrements.", verifier)
                        }
                        if !venir.isEmpty {
                            groupe("Visios en préparation", "Elles rejoindront vos enregistrements une fois transcrites et relues.", venir)
                        }
                    }
                    .padding(20)
                }
                // Une fenêtre attachée ne suit pas son contenu : un texte ouvert demande sa place.
                .frame(width: 460, height: etat.ouverts.isEmpty ? nil : 440)
                .foregroundStyle(AutisIdentite.texte).buttonStyle(BoutonAutis())
                // Le ton du bandeau, pour se détacher du carnet en clair comme en sombre. Le débord teinte la flèche.
                .background(AutisIdentite.fond.padding(-80))
            }
        }
    }

    @ViewBuilder private func groupe(_ titre: String, _ explication: String, _ visios: [EnregistrementResume]) -> some View {
        Text(titre).font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
        Text(explication).font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            .fixedSize(horizontal: false, vertical: true)
        ForEach(visios) { ligne($0) }
    }

    private func ligne(_ e: EnregistrementResume) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(e.titre).font(AutisIdentite.corps.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                    Text("\(jour(e.debutAt)) · \(e.etat)")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                }
                Spacer(minLength: 4)
                Button(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") { basculer(e) }
                    .accessibilityLabel("\(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") \(e.titre)")
                Button(role: .destructive) {
                    etat.enPreparation = false
                    etat.aSupprimer = e
                } label: {
                    Label("Supprimer \(e.titre)", systemImage: "trash").labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.borderless).foregroundStyle(AutisIdentite.danger)
                .help("Supprimer cet enregistrement")
            }
            if etat.ouverts.contains(e.id) { detail(e) }
            Rectangle().fill(AutisIdentite.bordure).frame(height: 1)
        }
    }

    @ViewBuilder private func detail(_ e: EnregistrementResume) -> some View {
        if let d = modele.details[e.id] {
            VStack(alignment: .leading, spacing: 12) {
                if d.attendRelecture {
                    Label("Relecture IA avec le contexte de la réunion…", systemImage: "clock")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                } else if d.relecture?.etat == "echec" {
                    Text("La relecture IA n’a pas abouti. Le texte brut est conservé.")
                        .font(AutisIdentite.detail)
                    Button("Réessayer la relecture") { modele.relire(e.id) }
                        .buttonStyle(BoutonAutis())
                } else if d.relecture?.etat == "corrige" {
                    Text("Transcription relue par l’IA.").font(AutisIdentite.detail)
                        .foregroundStyle(AutisIdentite.secondaire)
                }
                if let r = d.resume, !r.isEmpty {
                    Text("Résumé").font(AutisIdentite.detail.weight(.semibold))
                    Text(r).textSelection(.enabled).font(AutisIdentite.corps).lineSpacing(4)
                }
                if let t = d.transcript, !t.isEmpty {
                    Text("Texte").font(AutisIdentite.detail.weight(.semibold))
                    Text(t).textSelection(.enabled).font(AutisIdentite.corps).lineSpacing(4)
                    if let brut = d.transcriptBrut, !brut.isEmpty {
                        DisclosureGroup("Voir le texte avant relecture") {
                            Text(brut).textSelection(.enabled).font(AutisIdentite.corps).lineSpacing(4)
                        }.font(AutisIdentite.detail)
                    }
                } else {
                    Text("Pas encore de texte.").foregroundStyle(AutisIdentite.secondaire)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 10))
        } else {
            ProgressView().controlSize(.small).accessibilityLabel("Chargement du texte")
        }
    }

    private func basculer(_ e: EnregistrementResume) {
        if etat.ouverts.contains(e.id) { etat.ouverts.remove(e.id) } else {
            etat.ouverts.insert(e.id)
            modele.chargerDetail(e.id)
        }
    }

    private func heure(_ d: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f.string(from: d)
    }

    private func jour(_ d: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.dateFormat = "EEE d MMM, HH:mm"
        return f.string(from: d)
    }
}

/// Preuve que la visio est captée : votre micro et le son du Mac, chacun son niveau.
private struct NiveauxVisio: View {
    let jauge: JaugeNiveau
    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.1)) { contexte in
            VStack(alignment: .leading, spacing: 6) {
                ligne("Votre micro", .moi, contexte.date)
                ligne("Son du Mac", .autres, contexte.date)
            }
        }
        .accessibilityHidden(true)
    }

    private func ligne(_ nom: String, _ piste: Piste, _ date: Date) -> some View {
        HStack(spacing: 8) {
            Text(nom).font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire).frame(width: 70, alignment: .leading)
            ZStack(alignment: .leading) {
                Capsule().fill(AutisIdentite.bordure)
                Capsule().fill(AutisIdentite.succes).frame(width: 80 * jauge.niveau(piste, maintenant: date))
            }
            .frame(width: 80, height: 5)
        }
    }
}

private struct AlerteMicro: View {
    let jauge: JaugeNiveau
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { contexte in
            if jauge.muetteDepuis(.moi, maintenant: contexte.date) > 10 {
                Label("Autis n’entend rien dans votre micro. Vérifiez qu’il est branché et allumé.",
                      systemImage: "exclamationmark.triangle")
                    .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.danger)
                    .padding(.top, 10)
            }
        }
    }
}

extension TimeInterval {
    var dureeAutis: String { chrono(Int(self)) }
}
