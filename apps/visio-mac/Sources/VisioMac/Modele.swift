import AppKit
import Foundation
import UserNotifications
import VisioCore

// L'état partagé par la barre de menus et la fenêtre : un seul enregistrement à la fois, la liste
// des enregistrements de l'OS et les rendez-vous proches.
@MainActor
final class Modele: ObservableObject {
    @Published var proches: [RendezVousProche] = []
    @Published var enregistrements: [EnregistrementResume] = []
    @Published var details: [String: DetailSession] = [:]
    @Published var enCours: String?
    @Published private(set) var chrono: Chrono?
    @Published var message: String?
    @Published var occupe = false
    // Morceaux enregistrés sur ce Mac et pas encore reçus par l'OS.
    @Published var enAttente = 0

    @Published var onglet = "notes"
    @Published var noteChoisie: String?
    @Published var notesEnAttente = 0
    @Published var captureCarnet = false {
        didSet {
            if captureCarnet {
                if debutCarnet == nil { debutCarnet = Date() }
                veilleCarnet.activer()
            } else {
                debutCarnet = nil
                veilleCarnet.relacher()
            }
        }
    }
    @Published private(set) var debutCarnet: Date?
    /// Chaque demande ouvre les réglages de relecture dans le carnet.
    @Published private(set) var demandesReglages = 0
    private let veilleCarnet = ResteEveille()
    @Published var propositionReunion = false
    @Published var raccourciDictee = UserDefaults.standard.string(forKey: "raccourciDictee") ?? "espace" {
        didSet {
            UserDefaults.standard.set(raccourciDictee, forKey: "raccourciDictee")
            surRaccourci?()
        }
    }
    var surRaccourci: (() -> Void)?
    let dictee: Dictaphone
    let os: OsClient
    private let enregistreur: Enregistreur
    private let envois: FileEnvoi
    private let notes: FileNotesAutis?
    private let voix = ArretVocal()
    private var detecteur = Detecteur()
    private var minuteur: Timer?
    private var surveillance: Timer?
    private var relance: Timer?
    private var signes: Timer?
    private var signeEnCours = false

    init() {
        let defauts = UserDefaults.standard
        let base = URL(string: defauts.string(forKey: "osURL") ?? "http://127.0.0.1:4300")!
        os = OsClient(base: base, instance: defauts.string(forKey: "instance") ?? "simatis")
        let carnet = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Autis/notes-en-attente", isDirectory: true)
        // Aucun repli dans /tmp : un échec du stockage doit être expliqué avant toute capture.
        let fileNotes = try? FileNotesAutis(dossier: carnet, serveur: os)
        notes = fileNotes
        dictee = Dictaphone(os: os, notes: fileNotes)
        // L'enregistrement va d'abord sur ce Mac, puis part vers l'OS dès qu'il répond : une coupure
        // réseau pendant une visio ne fait plus rien perdre.
        let dossier = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Autis/envois", isDirectory: true)
        if let file = try? FileEnvoi(dossier: dossier, serveur: os) {
            envois = file
        } else {
            let secours = FileManager.default.temporaryDirectory.appendingPathComponent("Autis-envois", isDirectory: true)
            envois = try! FileEnvoi(dossier: secours, serveur: os)
        }
        enregistreur = Enregistreur(envois: envois)
        enregistreur.surErreur = { [weak self] texte in
            DispatchQueue.main.async { self?.message = texte }
        }
        let relais = dictee.relais
        enregistreur.surMicro = { [weak self] tampon in
            self?.voix.alimenter(tampon)
            relais.alimenter(tampon)
        }
        voix.surCommande = { [weak self] in
            Task { @MainActor in
                guard let self, self.enregistre else { return }
                self.arreter()
                self.notifier("Enregistrement arrêté", "Commande vocale reconnue.")
            }
        }
        // Détection de réunion : toutes les 2 s, qui utilise le micro ?
        surveillance = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.surveiller() }
        }
        minuteur = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.actualiser() }
        }
        relance = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.envoyerLeReste() }
        }
        signes = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.donnerSigne() }
        }
        Task { await actualiser() }
        Task { await envoyerLeReste() }
    }

    // L'OS affiche ce qu'Autis lui dit, et lui passe ce que Marc demande depuis l'OS.
    private func donnerSigne() async {
        guard enregistre, !signeEnCours else { return }
        signeEnCours = true
        defer { signeEnCours = false }
        guard let session = await enregistreur.sessionOuverte(), let etat = chrono,
              let commande = try? await os.donnerSigne(
                sessionId: session, enPause: etat.enPause, secondes: Int(etat.secondes(Date())))
        else { return }
        switch commande {
        case .pause: pause()
        case .reprendre: reprendre()
        case .arreter: arreter()
        }
    }

    func pause() {
        guard enregistre, !occupe, chrono?.enPause == false else { return }
        enregistreur.pause()
        chrono?.pause(Date())
    }

    func reprendre() {
        guard enregistre, !occupe, chrono?.enPause == true else { return }
        enregistreur.reprendre()
        chrono?.reprendre(Date())
    }

    // Renvoie ce qui attend sur ce Mac (OS injoignable pendant la visio, Autis relancé…).
    func envoyerLeReste() async {
        async let notesVidage: Void? = notes?.vider()
        await envois.vider()
        _ = await notesVidage
        notesEnAttente = await notes?.enAttente() ?? 0
        let reste = await envois.enAttente()
        if reste != enAttente {
            enAttente = reste
            if reste == 0 {
                if message?.hasPrefix("L'enregistrement est gardé") == true { message = nil }
                await actualiser()
            }
        }
    }

    func ouvrirNote(_ id: String? = nil) {
        noteChoisie = id
        onglet = "notes"
    }

    func ouvrirReglagesRelecture() {
        onglet = "notes"
        demandesReglages += 1
    }

    // Le carnet connaît le temps déjà enregistré avant une pause ou une reprise.
    func recalerCarnet(secondes: Int) {
        guard captureCarnet else { return }
        let debut = Date().addingTimeInterval(-TimeInterval(secondes))
        if abs((debutCarnet ?? .distantPast).timeIntervalSince(debut)) > 2 { debutCarnet = debut }
    }

    var adresseNotes: URL { noteChoisie.map(os.adresseNoteAutis) ?? os.adresseAutis }
    var enregistre: Bool { enCours != nil }
    var enPause: Bool { chrono?.enPause == true }
    var jauge: JaugeNiveau { enregistreur.jauge }
    var rendezVousActuel: RendezVousProche? { rendezVousDuMoment(proches, maintenant: Date()) }
    var adresseCockpit: URL { os.adresseCockpit }

    func actualiser() async {
        do {
            proches = ordonnerPourEnregistrer(try await os.rendezVousProches(), maintenant: Date())
            enregistrements = try await os.enregistrements()
            for id in details.keys.filter({ details[$0]?.attendRelecture == true }) {
                if let d = try? await os.detail(sessionId: id) { details[id] = d }
            }
            if message?.hasPrefix("L'OS") == true { message = nil }
        } catch {
            message = "L'OS ne répond pas (\(error.localizedDescription))."
        }
    }

    // `rendezVousId` nil : enregistrement libre, l'OS crée le rendez-vous.
    func demarrer(rendezVousId: String?, titre: String) {
        guard !occupe, !enregistre, !captureCarnet else { return }
        guard !dictee.actif else {
            message = "Terminez la dictée avant de démarrer une visio."
            return
        }
        propositionReunion = false
        occupe = true
        message = nil
        Task {
            do {
                try await enregistreur.demarrer(rendezVousId: rendezVousId)
                enCours = titre
                chrono = Chrono(debut: Date())
                voix.demarrer()
            } catch {
                message = (error as? OsErreur)?.message ?? error.localizedDescription
            }
            occupe = false
            await actualiser()
        }
    }

    func arreter() {
        guard enregistre, !occupe else { return }
        if dictee.etat == .ecoute { dictee.arreter() }
        occupe = true
        Task {
            voix.arreter()
            await enregistreur.arreter()
            await envoyerLeReste()
            enCours = nil
            chrono = nil
            occupe = false
            await actualiser()
        }
    }

    private func surveiller() {
        let apps = appsDeReunion(applisUtilisantLeMicro())
        let disponible = !occupe && !captureCarnet && !dictee.actif
        if !disponible { propositionReunion = false }
        switch detecteur.echantillon(apps: apps, enregistre: enregistre, maintenant: Date(), peutProposer: disponible) {
        case .proposer:
            propositionReunion = true
        case .retirerProposition:
            propositionReunion = false
        case .signalerFin:
            propositionReunion = false
            notifier("La réunion semble terminée", "L’enregistrement continue. Terminez-le manuellement dans Autis.")
        case nil:
            break
        }
    }

    func accepterReunion() {
        guard propositionReunion else { return }
        demarrerPourLaReunionEnCours()
    }

    func ignorerReunion() { propositionReunion = false }

    // Le rendez-vous de l'agenda qui a lieu maintenant, sinon un enregistrement libre.
    func demarrerPourLaReunionEnCours() {
        let rdv = rendezVousActuel
        demarrer(rendezVousId: rdv?.id, titre: rdv?.titre ?? "Enregistrement libre")
    }

    func notifier(_ titre: String, _ texte: String) {
        let contenu = UNMutableNotificationContent()
        contenu.title = titre
        contenu.body = texte
        contenu.sound = .default
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: UUID().uuidString, content: contenu, trigger: nil))
    }

    func chargerDetail(_ id: String) {
        Task {
            if let d = try? await os.detail(sessionId: id) { details[id] = d }
        }
    }

    func relire(_ id: String) {
        Task {
            do { details[id] = try await os.relire(sessionId: id) }
            catch { message = (error as? OsErreur)?.message ?? "La relecture n’a pas pu démarrer." }
        }
    }

    func supprimer(_ e: EnregistrementResume) {
        Task {
            do {
                try await os.supprimer(sessionId: e.id)
                details[e.id] = nil
                await actualiser()
            } catch {
                message = (error as? OsErreur)?.message ?? error.localizedDescription
            }
        }
    }
}
