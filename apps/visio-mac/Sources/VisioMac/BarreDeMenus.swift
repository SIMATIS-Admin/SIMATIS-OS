import AppKit
import Combine
import SwiftUI
import UserNotifications
import VisioCore

// Le cœur de l'appli : l'icône de la barre de menus, celle du Dock et la fenêtre. Tout l'état est
// dans `Modele`, partagé avec la fenêtre.
@MainActor
final class BarreDeMenus: NSObject, NSApplicationDelegate, NSMenuDelegate, UNUserNotificationCenterDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let menu = NSMenu()
    private let modele = Modele()
    private var fenetre: NSWindow?
    private var minuteur: Timer?
    private var raccourci: RaccourciDictee?
    private var barreDictee: BarreDictee?
    private var observationDictee: AnyCancellable?
    private var propositionReunion: PropositionReunion?
    private var observationReunion: AnyCancellable?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let centre = UNUserNotificationCenter.current()
        centre.delegate = self
        // Les anciennes bannières ne doivent plus proposer de démarrer une réunion déjà terminée.
        centre.setNotificationCategories([])
        Task {
            let anciennes = await centre.deliveredNotifications()
            centre.removeDeliveredNotifications(withIdentifiers: anciennes.filter {
                $0.request.content.categoryIdentifier == "REUNION"
            }.map { $0.request.identifier })
        }
        propositionReunion = PropositionReunion(modele: modele)
        observationReunion = modele.$propositionReunion.receive(on: DispatchQueue.main).sink { [weak self] visible in
            self?.propositionReunion?.afficher(visible)
        }
        centre.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        let raccourci = RaccourciDictee()
        self.raccourci = raccourci
        raccourci.action = { [weak self] in
            guard let self else { return }
            guard !self.modele.captureCarnet, !self.modele.occupe || self.modele.dictee.actif else { return }
            if !self.modele.dictee.actif { AutorisationInsertion.demanderUneFois() }
            self.modele.dictee.basculer(microVisio: self.modele.enregistre, cible: CibleInsertion.capturer(), depuisRaccourci: true)
        }
        modele.surRaccourci = { [weak self] in self?.configurerRaccourci() }
        modele.dictee.montrerResultat = { [weak self] in
            self?.modele.onglet = "dictee"
            self?.montrerFenetre()
        }
        barreDictee = BarreDictee(dictee: modele.dictee)
        observationDictee = modele.dictee.$etat.receive(on: DispatchQueue.main).sink { [weak self] etat in
            self?.barreDictee?.afficher(etat != .repos)
        }
        configurerRaccourci()
        menu.delegate = self
        item.menu = menu
        rafraichirTitre()
        minuteur = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.rafraichirTitre() }
        }
        montrerFenetre()
    }

    // La bannière s'affiche même quand l'appli est au premier plan.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async
        -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    // Un clic sur l'icône du Dock rouvre la fenêtre.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        montrerFenetre()
        return false
    }

    // Adresse visio-simatis://enregistrer, depuis le bouton « Enregistrer » de l'OS.
    func application(_ application: NSApplication, open urls: [URL]) {
        montrerFenetre()
        guard urls.contains(where: { $0.host == "enregistrer" }) else { return }
        let rdv = URLComponents(url: urls[0], resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "rdv" }?.value
        modele.demarrer(rendezVousId: rdv, titre: rdv == nil ? "Enregistrement libre" : "Rendez-vous")
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let dock = NSMenu()
        remplir(dock)
        return dock
    }

    private func montrerFenetre() {
        if fenetre == nil {
            let vue = NSHostingView(rootView: VueAppli(modele: modele))
            let f = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 980, height: 740),
                             styleMask: [.titled, .closable, .miniaturizable, .resizable],
                             backing: .buffered, defer: false)
            f.title = AutisIdentite.nom
            f.contentMinSize = AutisIdentite.tailleMin
            f.contentView = vue
            f.isReleasedWhenClosed = false
            f.center()
            fenetre = f
        }
        NSApp.activate(ignoringOtherApps: true)
        fenetre?.makeKeyAndOrderFront(nil)
    }

    private func configurerRaccourci() {
        if raccourci?.configurer(modele.raccourciDictee) == false {
            modele.dictee.message = "Raccourci déjà utilisé. Choisissez-en un autre dans Réglages."
            modele.dictee.echec = true
        }
    }

    private func rafraichirTitre() {
        let bouton = item.button
        bouton?.toolTip = modele.enAttente > 0
            ? "Autis · \(modele.enAttente) morceau(x) en attente d’envoi à l’OS"
            : "Autis · Enregistrer et transcrire une visio"
        if modele.dictee.actif {
            bouton?.image = NSImage(systemSymbolName: "mic.fill", accessibilityDescription: "Dictée en cours")
            bouton?.contentTintColor = modele.dictee.etat == .ecoute ? .systemRed : nil
            bouton?.title = modele.dictee.etat == .ecoute ? " Autis · Dictée" : " Autis …"
        } else if let secondes = modele.debutCarnet.map({ Date().timeIntervalSince($0) }) ?? modele.chrono?.secondes(Date()) {
            let temps = secondes.dureeAutis
            bouton?.image = modele.enPause
                ? NSImage(systemSymbolName: "pause.circle.fill", accessibilityDescription: "Enregistrement en pause")
                : NSImage(systemSymbolName: "record.circle.fill", accessibilityDescription: "Enregistrement en cours")
            bouton?.contentTintColor = modele.enPause ? nil : .systemRed
            bouton?.title = " " + temps
            // Visible aussi dans le Dock, au cas où l'icône de la barre de menus est cachée par l'encoche.
            NSApp.dockTile.badgeLabel = temps
        } else {
            if let image = AutisIdentite.image("autis-icone-macos") {
                image.size = NSSize(width: 22, height: 22)
                image.isTemplate = false
                bouton?.image = image
            } else {
                bouton?.image = NSImage(systemSymbolName: "doc.text", accessibilityDescription: "Autis")
            }
            bouton?.contentTintColor = nil
            bouton?.title = modele.occupe ? " Autis …" : " Autis"
            NSApp.dockTile.badgeLabel = nil
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        remplir(menu)
        Task { await modele.actualiser() }
    }

    private func remplir(_ menu: NSMenu) {
        menu.removeAllItems()
        func ajouter(_ titre: String, _ action: Selector, _ cle: String = "") {
            let i = NSMenuItem(title: titre, action: action, keyEquivalent: cle)
            i.target = self
            menu.addItem(i)
        }
        if let message = modele.message {
            menu.addItem(withTitle: message, action: nil, keyEquivalent: "")
            menu.addItem(.separator())
        }
        if modele.captureCarnet {
            menu.addItem(withTitle: "Enregistrement en cours · Écran maintenu allumé", action: nil, keyEquivalent: "")
            ajouter("Revenir à l’enregistrement", #selector(ouvrirNotes))
        } else if modele.enregistre {
            menu.addItem(withTitle: "\(modele.enPause ? "En pause" : "En cours") : \(modele.enCours ?? "")", action: nil, keyEquivalent: "")
            ajouter(modele.enPause ? "Reprendre l'enregistrement" : "Mettre en pause", #selector(basculerPause))
            ajouter("Arrêter l'enregistrement", #selector(arreter))
        } else {
            if let rdv = modele.rendezVousActuel { ajouter("Enregistrer « \(rdv.titre) »", #selector(demarrerRendezVous)) }
            ajouter(modele.rendezVousActuel == nil ? "Enregistrer une visio" : "Enregistrer une autre visio", #selector(demarrerLibre))
        }
        menu.addItem(.separator())
        ajouter("Mes notes", #selector(ouvrirNotes))
        ajouter("Dictée dans les apps", #selector(ouvrirDictee))
        ajouter("Ouvrir la fenêtre", #selector(ouvrirFenetre))
        ajouter("Voir les enregistrements dans l'OS", #selector(voirOS))
        ajouter("Quitter", #selector(quitter), "q")
    }

    @objc private func demarrerRendezVous() { modele.demarrerPourLaReunionEnCours() }
    @objc private func demarrerLibre() { modele.demarrer(rendezVousId: nil, titre: "Enregistrement libre") }
    @objc private func arreter() { modele.arreter() }
    @objc private func basculerPause() { modele.enPause ? modele.reprendre() : modele.pause() }
    @objc private func ouvrirDictee() { if !modele.captureCarnet { modele.onglet = "dictee" }; montrerFenetre() }
    @objc private func ouvrirNotes() { if !modele.dictee.actif { modele.ouvrirNote() }; montrerFenetre() }
    @objc private func ouvrirFenetre() { montrerFenetre() }
    @objc private func voirOS() { NSWorkspace.shared.open(modele.adresseCockpit) }

    @objc private func quitter() {
        guard !modele.captureCarnet else {
            modele.onglet = "notes"
            montrerFenetre()
            let alerte = NSAlert()
            alerte.messageText = "Un enregistrement est en cours."
            alerte.informativeText = "Terminez-le dans Mes notes avant de quitter Autis, pour conserver le dernier morceau."
            alerte.addButton(withTitle: "Revenir à l’enregistrement")
            alerte.runModal()
            return
        }
        modele.dictee.annuler()
        guard modele.enregistre else { NSApplication.shared.terminate(nil); return }
        modele.arreter()
        // L'envoi du dernier morceau et la clôture sont lancés : on laisse le temps de les finir.
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { NSApplication.shared.terminate(nil) }
    }
}
