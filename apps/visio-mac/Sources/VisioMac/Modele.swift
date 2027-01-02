import AppKit
import Combine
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

    @Published private(set) var navigation = NavigationAutis()
    /// Le carnet enregistre avec son propre micro : pas de visio en même temps.
    @Published private(set) var captureCarnet = false {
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
    private let veilleCarnet = ResteEveille()
    /// Le scribe écoute, cherche ou parle.
    @Published private(set) var scribeActif = false {
        didSet { scribeActif ? veilleScribe.activer() : veilleScribe.relacher() }
    }
    private let veilleScribe = ResteEveille()
    private var demandeScribe = DemandeScribe()
    @Published var propositionReunion = false
    @Published var raccourciScribe = UserDefaults.standard.string(forKey: "raccourciScribe") ?? "espace" {
        didSet {
            UserDefaults.standard.set(raccourciScribe, forKey: "raccourciScribe")
            surRaccourci?()
        }
    }
    @Published var raccourciRefuse = false
    var surRaccourci: (() -> Void)?
    let pont: PontCarnet
    private var microDeLaVisio: AnyCancellable?
    let os: OsClient
    private let enregistreur: Enregistreur
    private let envois: FileEnvoi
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
        pont = PontCarnet(adresse: os.adresseCarnet)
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
        enregistreur.surMicro = { [weak self] tampon in self?.voix.alimenter(tampon) }
        pont.surMessage = { [weak self] in self?.recevoir($0) }
        // Dès le démarrage d'une visio, et jusqu'à sa fin complète, le micro lui appartient.
        microDeLaVisio = $occupe.combineLatest($enCours).map { $0 || $1 != nil }.removeDuplicates()
            .sink { [weak self] in self?.pont.envoyer(.visio($0)) }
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
        await envois.vider()
        let reste = await envois.enAttente()
        if reste != enAttente {
            enAttente = reste
            if reste == 0 {
                if message?.hasPrefix("L'enregistrement est gardé") == true { message = nil }
                await actualiser()
            }
        }
    }

    func aller(_ rubrique: RubriqueAutis) {
        navigation.aller(rubrique)
        pont.envoyer(.rubrique(rubrique))
    }

    func ouvrirReglages() { navigation.ouvrirReglagesMac() }

    func ouvrirReglagesCarnet() {
        navigation.ouvrirReglagesCarnet()
        pont.ouvrirReglages()
    }

    /// Le raccourci : parler, puis envoyer sa question. Le carnet décide selon ce que fait le scribe.
    func parlerAuScribe() {
        navigation.aller(.scribe)
        if pont.pret { pont.envoyer(.parler); return }
        demandeScribe.demander(Date())
        pont.reessayer()
    }

    private func recevoir(_ message: PontCarnet.Message) {
        switch message {
        case .pret:
            // Une page rechargée revient à son début : elle retrouve la rubrique et l'état du micro.
            if navigation.rubrique == nil, navigation.carnetVisible { navigation.aller(navigation.derniere) }
            pont.envoyer(.rubrique(navigation.derniere))
            pont.envoyer(.visio(occupe || enregistre))
            if demandeScribe.prendre(Date()) { pont.envoyer(.parler) }
        case .rubrique(let valeur): navigation.recu(valeur)
        case .capture(let active): captureCarnet = active
        case .duree(let secondes): recalerCarnet(secondes: secondes)
        case .scribe(let actif): scribeActif = actif
        case .perdu:
            captureCarnet = false
            scribeActif = false
        }
    }

    // Le carnet connaît le temps déjà enregistré avant une pause ou une reprise.
    private func recalerCarnet(secondes: Int) {
        guard captureCarnet else { return }
        let debut = Date().addingTimeInterval(-TimeInterval(secondes))
        if abs((debutCarnet ?? .distantPast).timeIntervalSince(debut)) > 2 { debutCarnet = debut }
    }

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
        guard !occupe, !enregistre else { return }
        guard !captureCarnet else {
            message = "Terminez l’enregistrement en cours dans le carnet avant de démarrer une visio."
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
        let disponible = !occupe && !captureCarnet && !scribeActif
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
