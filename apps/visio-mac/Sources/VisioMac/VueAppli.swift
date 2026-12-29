import AppKit
import SwiftUI
import VisioCore

@MainActor
final class EtatVue: ObservableObject {
    /// Nil tant que Marc n'a rien choisi : le rendez-vous du moment est alors proposé.
    @Published var rendezVousChoisi: String?
    @Published var ouverts: Set<String> = []
    @Published var aSupprimer: EnregistrementResume?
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
                        EntetePageAutis(titre: "Visio", sousTitre: "Autis enregistre votre micro et le son du Mac. Le texte arrive dans Mes notes.")
                        enregistrer
                        aSuivre
                        dernieres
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
        VStack(spacing: 6) {
            AutisPapyrus().stroke(AutisIdentite.action, lineWidth: 1.7)
                .frame(width: 27, height: 27).accessibilityHidden(true)
                .padding(.top, 16).padding(.bottom, 18)
            destination("Notes", icone: "doc.text", onglet: "notes")
            destination("Dictée", icone: "waveform", onglet: "dictee", aide: "Dictée dans les apps")
            destination("Visio", icone: "video", onglet: "visio")
            Spacer(minLength: 24)
            if modele.notesEnAttente > 0 {
                Label("\(modele.notesEnAttente)", systemImage: "icloud.and.arrow.up")
                    .font(AutisIdentite.legende).foregroundStyle(AutisIdentite.secondaire)
                    .help("\(modele.notesEnAttente) note(s) sur ce Mac, en attente de connexion")
                    .accessibilityLabel("\(modele.notesEnAttente) note(s) sur ce Mac, en attente de connexion")
            }
            destination("Réglages", icone: "slider.horizontal.3", onglet: "reglages")
            Button { NSWorkspace.shared.open(modele.adresseCockpit) } label: {
                etiquette("OS", icone: "arrow.up.right.square", active: false)
            }
            .buttonStyle(.plain).foregroundStyle(AutisIdentite.secondaire)
            .help("Ouvrir SIMATIS OS dans le navigateur").accessibilityLabel("Ouvrir SIMATIS OS")
        }
        .padding(.horizontal, 6).padding(.bottom, 10).frame(width: 76).frame(maxHeight: .infinity)
        .background(AutisIdentite.fond)
    }

    private func destination(_ titre: String, icone: String, onglet: String, aide: String? = nil) -> some View {
        Button { modele.onglet = onglet } label: {
            etiquette(titre, icone: icone, active: modele.onglet == onglet)
        }
        .buttonStyle(.plain)
        .help(aide ?? titre).accessibilityLabel(aide ?? titre)
        .accessibilityAddTraits(modele.onglet == onglet ? .isSelected : [])
    }

    private func etiquette(_ titre: String, icone: String, active: Bool) -> some View {
        VStack(spacing: 4) {
            Image(systemName: icone).font(.system(size: 18)).frame(height: 22)
            Text(titre).font(AutisIdentite.legende.weight(active ? .semibold : .regular))
        }
        .frame(maxWidth: .infinity, minHeight: 54)
        .background(active ? AutisIdentite.action.opacity(0.09) : .clear, in: RoundedRectangle(cornerRadius: 8))
        .contentShape(Rectangle())
    }

    private var entete: some View {
        HStack(spacing: 12) {
            Text(modele.onglet == "dictee" ? "Dictée dans les apps" : modele.onglet == "reglages" ? "Réglages" : "Visio")
                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            Spacer()
            if modele.captureCarnet {
                Button { modele.onglet = "notes" } label: {
                    Label("Enregistrement en cours · Ouvrir", systemImage: "record.circle.fill")
                }
                .foregroundStyle(AutisIdentite.danger)
            }
            if modele.enregistre, let chrono = modele.chrono {
                TimelineView(.periodic(from: .now, by: 1)) { contexte in
                    Label(chrono.secondes(contexte.date).dureeAutis, systemImage: chrono.enPause ? "pause.circle.fill" : "record.circle.fill")
                        .font(AutisIdentite.detail.monospacedDigit()).foregroundStyle(chrono.enPause ? AutisIdentite.secondaire : AutisIdentite.danger)
                        .accessibilityLabel(chrono.enPause ? "Enregistrement de visio en pause" : "Enregistrement de visio en cours")
                }
            }
        }
        .padding(.horizontal, 32).frame(height: 60)
    }

    private var enregistrer: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(modele.enPause ? "Enregistrement en pause" : modele.enregistre ? "Enregistrement en cours" : "Nouvel enregistrement")
                        .font(.title3.weight(.semibold))
                    Text(modele.enregistre ? (modele.enCours ?? "Enregistrement libre") : consigne)
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            if modele.enregistre {
                NiveauxVisio(jauge: modele.jauge)
                Button { modele.enPause ? modele.reprendre() : modele.pause() } label: {
                    Label(modele.enPause ? "Reprendre l’enregistrement" : "Mettre en pause",
                          systemImage: modele.enPause ? "play.fill" : "pause.fill")
                        .frame(maxWidth: .infinity, minHeight: 24)
                }
                .buttonStyle(BoutonAutis()).disabled(modele.occupe)
                Button { modele.arreter() } label: {
                    HStack(spacing: 8) {
                        if modele.occupe { ProgressView().controlSize(.small) }
                        Label("Arrêter l’enregistrement", systemImage: "stop.fill")
                    }
                    .frame(maxWidth: .infinity, minHeight: 24)
                }
                .buttonStyle(BoutonAutis(principal: true, destructif: true)).disabled(modele.occupe)
            } else {
                Picker("Pour le rendez-vous", selection: Binding(get: { choisi }, set: { etat.rendezVousChoisi = $0 })) {
                    Text("Enregistrement libre").tag("")
                    ForEach(modele.proches.prefix(8), id: \.id) { r in
                        Text("\(heure(r.debut))  \(r.titre)").tag(r.id)
                    }
                }
                .controlSize(.large)
                Button {
                    let rdv = modele.proches.first { $0.id == choisi }
                    etat.rendezVousChoisi = nil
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
        }
        .padding(20)
        .background(AutisIdentite.fond, in: RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(AutisIdentite.bordure, lineWidth: 1) }
    }

    private var choisi: String { etat.rendezVousChoisi ?? modele.rendezVousActuel?.id ?? "" }
    private var consigne: String {
        etat.rendezVousChoisi == nil && modele.rendezVousActuel != nil
            ? "Votre rendez-vous du moment est déjà choisi."
            : "Choisissez un rendez-vous ou enregistrez librement."
    }

    // Seulement ce qui n'est pas encore dans Mes notes : le reste s'y range et s'y cherche.
    @ViewBuilder private var aSuivre: some View {
        let visios = modele.enregistrements.filter { !$0.dansLeCarnet }
        if !visios.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                Text("Pas encore dans Mes notes").font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                ForEach(visios) { e in
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(alignment: .top, spacing: 12) {
                            resume(e, precision: e.etat)
                            Spacer(minLength: 4)
                            Button(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") { basculer(e) }
                                .accessibilityLabel("\(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") \(e.titre)")
                            Button(role: .destructive) { etat.aSupprimer = e } label: {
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
            }
        }
    }

    @ViewBuilder private var dernieres: some View {
        let visios = modele.enregistrements.filter(\.dansLeCarnet).prefix(3)
        if !visios.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                Text("Dernières visios").font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                ForEach(visios) { e in
                    HStack(alignment: .top, spacing: 12) {
                        resume(e, precision: nil)
                        Spacer(minLength: 4)
                        Button("Ouvrir") { modele.ouvrirNote(e.id) }.accessibilityLabel("Ouvrir \(e.titre)")
                    }
                    Rectangle().fill(AutisIdentite.bordure).frame(height: 1)
                }
                Text("Toutes vos visios se trouvent dans Mes notes.")
                    .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
            }
        }
    }

    private func resume(_ e: EnregistrementResume, precision: String?) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(e.titre).font(AutisIdentite.corps.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
            Text([jour(e.debutAt), precision].compactMap { $0 }.joined(separator: " · "))
                .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire)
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
            VStack(alignment: .leading, spacing: 8) {
                ligne("Votre micro", .moi, contexte.date)
                ligne("Son du Mac", .autres, contexte.date)
                if jauge.muetteDepuis(.moi, maintenant: contexte.date) > 10 {
                    Label("Autis n’entend rien dans votre micro. Vérifiez qu’il est branché et allumé.",
                          systemImage: "exclamationmark.triangle")
                        .font(AutisIdentite.detail).foregroundStyle(AutisIdentite.danger)
                }
            }
        }
    }

    private func ligne(_ nom: String, _ piste: Piste, _ date: Date) -> some View {
        HStack(spacing: 12) {
            Text(nom).font(AutisIdentite.detail).foregroundStyle(AutisIdentite.secondaire).frame(width: 90, alignment: .leading)
            GeometryReader { cadre in
                ZStack(alignment: .leading) {
                    Capsule().fill(AutisIdentite.bordure)
                    Capsule().fill(AutisIdentite.succes)
                        .frame(width: cadre.size.width * jauge.niveau(piste, maintenant: date))
                }
            }
            .frame(height: 6)
        }
        .accessibilityHidden(true)
    }
}
