import AppKit
import SwiftUI
import VisioCore

@MainActor
final class EtatVue: ObservableObject {
    @Published var rendezVousChoisi = ""
    @Published var ouverts: Set<String> = []
    @Published var aSupprimer: EnregistrementResume?
    @Published var recherche = ""
}

struct VueAppli: View {
    @ObservedObject var modele: Modele
    // ObservableObject évite de dépendre du plugin de macros de Xcode.
    @StateObject private var etat = EtatVue()

    var body: some View {
        HStack(spacing: 0) {
            navigation
            Divider()
            ZStack {
                // Le carnet reste vivant : changer de fonction conserve la saisie et la note ouverte.
                VueBibliotheque(modele: modele)
                    .opacity(modele.onglet == "notes" ? 1 : 0)
                    .allowsHitTesting(modele.onglet == "notes")
                    .accessibilityHidden(modele.onglet != "notes")
                if modele.onglet != "notes" { contenuNatif }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundStyle(AutisIdentite.texte)
        .background(AutisIdentite.surface)
        .tint(AutisIdentite.action)
        .buttonStyle(BoutonAutis())
        .frame(minWidth: AutisIdentite.tailleMin.width, minHeight: AutisIdentite.tailleMin.height)
    }

    private var contenuNatif: some View {
        VStack(spacing: 0) {
            entete
            Divider()
            if modele.onglet == "dictee" {
                VueDictaphone(dictee: modele.dictee, modele: modele)
            } else if modele.onglet == "reglages" {
                VueReglages(modele: modele, dictee: modele.dictee)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 28) {
                        if let message = modele.message {
                            Label(message, systemImage: "exclamationmark.triangle")
                                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.danger)
                                .textSelection(.enabled)
                                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                                .background(AutisIdentite.fondDanger, in: RoundedRectangle(cornerRadius: 10))
                        }
                        if modele.enAttente > 0 {
                            Label(modele.enAttente == 1
                                ? "1 morceau en attente d’envoi à l’OS, conservé sur ce Mac."
                                : "\(modele.enAttente) morceaux en attente d’envoi à l’OS, conservés sur ce Mac.",
                                  systemImage: "icloud.and.arrow.up")
                                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                        }
                        EntetePageAutis(titre: "Visios", sousTitre: "Enregistrez une conversation, puis retrouvez son texte dans Mes notes.")
                        enregistrer
                        liste
                    }
                    .frame(maxWidth: 680).padding(32).frame(maxWidth: .infinity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AutisIdentite.surface)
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

    private var navigation: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 9) {
                AutisPapyrus().stroke(AutisIdentite.action, lineWidth: 1.7)
                    .frame(width: 27, height: 27).accessibilityHidden(true)
                Text("autis").font(.title2.weight(.bold))
            }
            .padding(.horizontal, 12).padding(.top, 16).padding(.bottom, 8)
            Text("Espace privé").font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
                .padding(.horizontal, 12).padding(.bottom, 24)
            destination("Mes notes", icone: "doc.text", onglet: "notes")
            destination("Dictée dans les apps", icone: "waveform", onglet: "dictee")
            destination("Visios", icone: "video", onglet: "visio")
            Spacer(minLength: 24)
            if modele.notesEnAttente > 0 {
                Label("\(modele.notesEnAttente) note(s) sur ce Mac, en attente de connexion", systemImage: "icloud.and.arrow.up")
                    .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
                    .fixedSize(horizontal: false, vertical: true).padding(12)
            }
            destination("Réglages", icone: "slider.horizontal.3", onglet: "reglages")
            Button { NSWorkspace.shared.open(modele.adresseCockpit) } label: {
                Label("Ouvrir SIMATIS OS", systemImage: "arrow.up.right.square")
                    .font(AutisIdentite.detail).frame(maxWidth: .infinity, alignment: .leading).padding(12)
            }
            .buttonStyle(.plain).foregroundStyle(AutisIdentite.secondaire)
            .help("Ouvrir SIMATIS OS dans le navigateur")
        }
        .padding(12).frame(width: 208).frame(maxHeight: .infinity)
        .background(AutisIdentite.fond)
    }

    private func destination(_ titre: String, icone: String, onglet: String) -> some View {
        Button { modele.onglet = onglet } label: {
            Label(titre, systemImage: icone)
                .font(AutisIdentite.detail.weight(modele.onglet == onglet ? .semibold : .regular))
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12).frame(minHeight: 44)
                .background(modele.onglet == onglet ? AutisIdentite.action.opacity(0.09) : .clear,
                            in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(modele.onglet == onglet ? .isSelected : [])
    }

    private var entete: some View {
        HStack(spacing: 12) {
            Text(modele.onglet == "dictee" ? "Dictée dans les apps" : modele.onglet == "reglages" ? "Réglages" : "Visios")
                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            Spacer()
            if modele.captureCarnet {
                Button { modele.onglet = "notes" } label: {
                    Label("Session en cours · Ouvrir", systemImage: "record.circle.fill")
                }
                .foregroundStyle(AutisIdentite.danger)
            }
            if modele.enregistre, let debut = modele.debut {
                TimelineView(.periodic(from: .now, by: 1)) { contexte in
                    Label(contexte.date.timeIntervalSince(debut).dureeAutis, systemImage: "record.circle.fill")
                        .font(AutisIdentite.detail.monospacedDigit()).foregroundStyle(AutisIdentite.danger)
                        .accessibilityLabel("Enregistrement de visio en cours")
                }
            }
        }
        .padding(.horizontal, 32).frame(height: 60)
    }

    private var enregistrer: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(modele.enregistre ? "Enregistrement en cours" : "Nouvel enregistrement")
                        .font(.title3.weight(.semibold))
                    Text(modele.enregistre ? (modele.enCours ?? "Enregistrement libre") : "Choisissez un rendez-vous ou enregistrez librement.")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            if modele.enregistre {
                Button { modele.arreter() } label: {
                    HStack(spacing: 8) {
                        if modele.occupe { ProgressView().controlSize(.small) }
                        Label("Arrêter l’enregistrement", systemImage: "stop.fill")
                    }
                    .frame(maxWidth: .infinity, minHeight: 24)
                }
                .buttonStyle(BoutonAutis(principal: true, destructif: true)).disabled(modele.occupe)
            } else {
                Picker("Pour le rendez-vous", selection: $etat.rendezVousChoisi) {
                    Text("Enregistrement libre").tag("")
                    ForEach(modele.proches.prefix(8), id: \.id) { r in
                        Text("\(heure(r.debut))  \(r.titre)").tag(r.id)
                    }
                }
                .controlSize(.large)
                Button {
                    let rdv = modele.proches.first { $0.id == etat.rendezVousChoisi }
                    modele.demarrer(rendezVousId: rdv?.id, titre: rdv?.titre ?? "Enregistrement libre")
                } label: {
                    HStack(spacing: 8) {
                        if modele.occupe { ProgressView().controlSize(.small) }
                        Label("Enregistrer", systemImage: "record.circle")
                    }
                    .frame(maxWidth: .infinity, minHeight: 24)
                }
                .buttonStyle(BoutonAutis(principal: true))
                .disabled(modele.occupe)
            }
            HStack(spacing: 6) {
                Image(systemName: "mic")
                Text("Micro et son du Mac")
            }
            .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
        }
        .padding(20)
        .background(AutisIdentite.fond, in: RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(AutisIdentite.bordure, lineWidth: 1) }
    }

    private var liste: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Enregistrements récents").font(.title3.weight(.semibold))
                Spacer()
                Text("\(modele.enregistrements.count)").font(AutisIdentite.detail.monospacedDigit())
                    .foregroundStyle(AutisIdentite.secondaire)
                    .accessibilityLabel("\(modele.enregistrements.count) enregistrements")
            }
            Button { modele.ouvrirNote() } label: {
                Label("Renommer et ranger dans Mes notes", systemImage: "folder")
            }
            Text("Les enregistrements transcrits sont disponibles dans Mes notes : dossiers, sous-dossiers et archives.")
                .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
            TextField("Rechercher un enregistrement", text: $etat.recherche)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("Rechercher un enregistrement")
            if !modele.enregistrements.isEmpty && enregistrementsFiltres.isEmpty {
                Text("Aucun enregistrement ne correspond à cette recherche.")
                    .foregroundStyle(AutisIdentite.secondaire).padding(.vertical, 24)
            }
            if modele.enregistrements.isEmpty {
                VStack(spacing: 12) {
                    AutisLotus().stroke(AutisIdentite.succes, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                        .frame(width: 46, height: 46).accessibilityHidden(true)
                    Text("Aucun enregistrement pour l’instant.").font(AutisIdentite.corps.weight(.medium))
                    Text("Vos enregistrements et leur texte apparaîtront ici.")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 30)
            }
            ForEach(enregistrementsFiltres) { e in
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 7) {
                            Text(e.titre).font(AutisIdentite.corps.weight(.semibold))
                                .fixedSize(horizontal: false, vertical: true)
                            Text(jour(e.debutAt)).font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
                            Text(e.etat).font(AutisIdentite.legende.weight(.medium))
                                .foregroundStyle(e.aResume ? AutisIdentite.succes : AutisIdentite.secondaire)
                        }
                        Spacer(minLength: 4)
                        if e.statut == "transcrit" {
                            Button("Ranger") { modele.ouvrirNote(e.id) }
                                .help("Ouvrir cet enregistrement dans Mes notes pour le renommer, le déplacer ou l’archiver")
                        }
                        Button(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") { basculer(e) }
                            .controlSize(.regular).fixedSize()
                        Button(role: .destructive) { etat.aSupprimer = e } label: {
                            Label("Supprimer", systemImage: "trash").labelStyle(.iconOnly)
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .buttonStyle(.borderless).foregroundStyle(AutisIdentite.danger)
                        .help("Supprimer cet enregistrement")
                    }
                    if etat.ouverts.contains(e.id) { detail(e) }
                    Rectangle().fill(AutisIdentite.bordure).frame(height: 1)
                }
                .padding(.top, 2)
            }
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

    private var enregistrementsFiltres: [EnregistrementResume] {
        rechercherEnregistrements(modele.enregistrements, texte: etat.recherche)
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
