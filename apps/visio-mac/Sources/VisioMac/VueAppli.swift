import AppKit
import SwiftUI
import VisioCore

@MainActor
final class EtatVue: ObservableObject {
    @Published var rendezVousChoisi = ""
    @Published var ouverts: Set<String> = []
    @Published var aSupprimer: EnregistrementResume?
}

struct VueAppli: View {
    @ObservedObject var modele: Modele
    // ObservableObject évite de dépendre du plugin de macros de Xcode.
    @StateObject private var etat = EtatVue()

    var body: some View {
        VStack(spacing: 0) {
            entete
            Picker("Mode d’Autis", selection: $modele.onglet) {
                Text("Visios").tag("visio")
                Text("Dictaphone").tag("dictee")
            }
            .pickerStyle(.segmented).padding(.horizontal, 24).padding(.top, 16)
            if modele.onglet == "dictee" {
                VueDictaphone(dictee: modele.dictee, modele: modele)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        if let message = modele.message {
                            Label {
                                Text(message).textSelection(.enabled)
                            } icon: {
                                Image(systemName: "exclamationmark.triangle")
                            }
                            .font(.callout).foregroundStyle(AutisIdentite.danger)
                            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                            .background(AutisIdentite.fondDanger, in: RoundedRectangle(cornerRadius: 10))
                            .accessibilityElement(children: .combine)
                        }
                        if modele.enAttente > 0 {
                            Label {
                                Text(modele.enAttente == 1
                                    ? "1 morceau d’enregistrement attend sur ce Mac : il partira vers l’OS dès qu’il répondra."
                                    : "\(modele.enAttente) morceaux d’enregistrement attendent sur ce Mac : ils partiront vers l’OS dès qu’il répondra.")
                            } icon: {
                                Image(systemName: "icloud.and.arrow.up")
                            }
                            .font(.callout).foregroundStyle(.secondary)
                            .accessibilityElement(children: .combine)
                        }
                        enregistrer
                        liste
                    }
                    .frame(maxWidth: 760)
                    .padding(24)
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .foregroundStyle(AutisIdentite.texte)
        .background(AutisIdentite.fond)
        .tint(AutisIdentite.action)
        .frame(minWidth: 480, minHeight: 560)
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

    private var entete: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 16) {
                AutisLogo().frame(width: 166, height: 44)
                Spacer(minLength: 8)
                Button { NSWorkspace.shared.open(modele.adresseCockpit) } label: {
                    Label("Ouvrir l’OS", systemImage: "arrow.up.right")
                        .font(.callout.weight(.medium))
                }
                .buttonStyle(.bordered).tint(.white).foregroundStyle(.white)
                .help("Ouvrir SIMATIS OS")
            }
            HStack(alignment: .center, spacing: 12) {
                Text("La mémoire de vos échanges.")
                    .font(.callout).foregroundStyle(.white.opacity(0.82))
                Spacer(minLength: 0)
                if modele.enregistre, let debut = modele.debut {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let s = max(0, Int(ctx.date.timeIntervalSince(debut)))
                        HStack(spacing: 7) {
                            Circle().fill(AutisIdentite.menthe).frame(width: 7, height: 7)
                            Text(String(format: "%02d:%02d", s / 60, s % 60))
                                .font(.callout.monospacedDigit().weight(.semibold))
                        }
                        .foregroundStyle(.white)
                        .accessibilityLabel("Durée de l’enregistrement : \(s / 60) minutes et \(s % 60) secondes")
                    }
                }
            }
        }
        .padding(24)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AutisIdentite.marine)
        .overlay(alignment: .bottom) {
            AutisNil().stroke(AutisIdentite.menthe.opacity(0.23), lineWidth: 1)
                .frame(height: 10).clipped().allowsHitTesting(false).accessibilityHidden(true)
        }
    }

    private var enregistrer: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(modele.enregistre ? "Enregistrement en cours" : "Nouvel enregistrement")
                        .font(.title3.weight(.semibold))
                    Text(modele.enregistre ? (modele.enCours ?? "Enregistrement libre") : "Choisissez un rendez-vous ou enregistrez librement.")
                        .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                AutisPapyrus().stroke(AutisIdentite.succes, style: StrokeStyle(lineWidth: 1.7, lineCap: .round, lineJoin: .round))
                    .frame(width: 32, height: 32).accessibilityHidden(true)
            }
            if modele.enregistre {
                Button { modele.arreter() } label: {
                    HStack(spacing: 8) {
                        if modele.occupe { ProgressView().controlSize(.small) }
                        Label("Arrêter l’enregistrement", systemImage: "stop.fill")
                    }
                    .frame(maxWidth: .infinity, minHeight: 24)
                }
                .controlSize(.large).buttonStyle(.borderedProminent)
                .tint(AutisIdentite.danger).disabled(modele.occupe)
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
                .controlSize(.large).buttonStyle(.borderedProminent)
                .disabled(modele.occupe)
            }
            HStack(spacing: 6) {
                Image(systemName: "mic")
                Text("Micro et son du Mac")
            }
            .font(.caption).foregroundStyle(AutisIdentite.secondaire)
        }
        .padding(20)
        .background(AutisIdentite.surface, in: RoundedRectangle(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(AutisIdentite.bordure, lineWidth: 1) }
    }

    private var liste: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Enregistrements").font(.title3.weight(.semibold))
                Spacer()
                Text("\(modele.enregistrements.count)").font(.callout.monospacedDigit())
                    .foregroundStyle(AutisIdentite.secondaire)
                    .accessibilityLabel("\(modele.enregistrements.count) enregistrements")
            }
            if modele.enregistrements.isEmpty {
                VStack(spacing: 12) {
                    AutisLotus().stroke(AutisIdentite.succes, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                        .frame(width: 46, height: 46).accessibilityHidden(true)
                    Text("Aucun enregistrement pour l’instant.").font(.body.weight(.medium))
                    Text("Vos enregistrements et leur texte apparaîtront ici.")
                        .font(.callout).foregroundStyle(AutisIdentite.secondaire)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 30)
            }
            ForEach(modele.enregistrements) { e in
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 7) {
                            Text(e.titre).font(.body.weight(.semibold))
                                .fixedSize(horizontal: false, vertical: true)
                            Text(jour(e.debutAt)).font(.caption).foregroundStyle(AutisIdentite.secondaire)
                            Text(e.etat).font(.caption.weight(.medium))
                                .foregroundStyle(e.aResume ? AutisIdentite.succes : AutisIdentite.secondaire)
                        }
                        Spacer(minLength: 4)
                        Button(etat.ouverts.contains(e.id) ? "Masquer" : "Voir") { basculer(e) }
                            .controlSize(.regular).fixedSize()
                        Button(role: .destructive) { etat.aSupprimer = e } label: {
                            Label("Supprimer", systemImage: "trash").labelStyle(.iconOnly)
                                .frame(minWidth: 24, minHeight: 24)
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
                if let r = d.resume, !r.isEmpty {
                    Text("Résumé").font(.callout.weight(.semibold))
                    Text(r).textSelection(.enabled).font(.body).lineSpacing(4)
                }
                if let t = d.transcript, !t.isEmpty {
                    Text("Texte").font(.callout.weight(.semibold))
                    Text(t).textSelection(.enabled).font(.body).lineSpacing(4)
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
