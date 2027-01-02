import AppKit
import Combine
import SwiftUI
import UserNotifications
import VisioCore

// Le cœur de l'appli : l'icône de la barre de menus, celle du Dock et la fenêtre. Tout l'état est
// dans `Modele`, partagé avec la fenêtre.
@MainActor
final class BarreDeMenus: NSObject, NSApplicationDelegate, NSMenuDelegate, UNUserNotificationCenterDelegate, NSWindowDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let menu = NSMenu()
    private let modele = Modele()
    private var fenetre: NSWindow?
    private var minuteur: Timer?
    private var raccourci: RaccourciScribe?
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
        let raccourci = RaccourciScribe()
        self.raccourci = raccourci
        raccourci.action = { [weak self] in self?.parlerAuScribe() }
        modele.surRaccourci = { [weak self] in self?.configurerRaccourci() }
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
        // Le bandeau des visios dit ce qui empêcherait de démarrer.
        modele.revenirAuxEnregistrements()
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
            f.delegate = self
            f.center()
            fenetre = f
        }
        NSApp.activate(ignoringOtherApps: true)
        fenetre?.makeKeyAndOrderFront(nil)
    }

    // Une fenêtre fermée ne laisse pas de micro ouvert derrière elle.
    func windowWillClose(_ notification: Notification) { modele.taire() }

    private func configurerRaccourci() {
        modele.raccourciRefuse = raccourci?.configurer(modele.raccourciScribe) == false
    }

    @objc private func parlerAuScribe() {
        montrerFenetre()
        modele.parlerAuScribe()
    }

    private func rafraichirTitre() {
        let bouton = item.button
        bouton?.toolTip = modele.enAttente > 0
            ? "Autis · \(modele.enAttente) morceau(x) en attente d’envoi à l’OS"
            : "Autis · Enregistrer, ou parler au scribe"
        // L'enregistrement d'abord : une question écrite au scribe ne doit pas cacher qu'il continue.
        if let secondes = modele.debutCarnet.map({ Date().timeIntervalSince($0) }) ?? modele.chrono?.secondes(Date()) {
            let temps = secondes.dureeAutis
            bouton?.image = modele.enPause
                ? NSImage(systemSymbolName: "pause.circle.fill", accessibilityDescription: "Enregistrement en pause")
                : NSImage(systemSymbolName: "record.circle.fill", accessibilityDescription: "Enregistrement en cours")
            bouton?.contentTintColor = modele.enPause ? nil : .systemRed
            bouton?.title = " " + temps
            // Visible aussi dans le Dock, au cas où l'icône de la barre de menus est cachée par l'encoche.
            NSApp.dockTile.badgeLabel = temps
        } else if modele.scribeActif {
            bouton?.image = NSImage(systemSymbolName: "text.bubble.fill", accessibilityDescription: "Conversation avec le scribe")
            bouton?.contentTintColor = nil
            bouton?.title = " Autis · Scribe"
            NSApp.dockTile.badgeLabel = nil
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
            ajouter("Revenir à l’enregistrement", #selector(revenirAuxEnregistrements))
        } else if modele.enregistre {
            menu.addItem(withTitle: "\(modele.enPause ? "En pause" : "En cours") : \(modele.enCours ?? "")", action: nil, keyEquivalent: "")
            ajouter(modele.enPause ? "Reprendre l'enregistrement" : "Mettre en pause", #selector(basculerPause))
            ajouter("Arrêter l'enregistrement", #selector(arreter))
        } else {
            if let rdv = modele.rendezVousActuel { ajouter("Enregistrer « \(rdv.titre) »", #selector(demarrerRendezVous)) }
            ajouter(modele.rendezVousActuel == nil ? "Enregistrer une visio" : "Enregistrer une autre visio", #selector(demarrerLibre))
        }
        menu.addItem(.separator())
        ajouter("Enregistrements", #selector(ouvrirEnregistrements))
        ajouter("Parler au scribe", #selector(parlerAuScribe))
        ajouter("Ouvrir la fenêtre", #selector(ouvrirFenetre))
        ajouter("Voir les enregistrements dans l'OS", #selector(voirOS))
        ajouter("Quitter", #selector(quitter), "q")
    }

    @objc private func demarrerRendezVous() { modele.demarrerPourLaReunionEnCours() }
    @objc private func demarrerLibre() { modele.demarrer(rendezVousId: nil, titre: "Enregistrement libre") }
    @objc private func arreter() { modele.arreter() }
    @objc private func basculerPause() { modele.enPause ? modele.reprendre() : modele.pause() }
    @objc private func ouvrirEnregistrements() { modele.aller(.enregistrements); montrerFenetre() }
    @objc private func revenirAuxEnregistrements() { modele.revenirAuxEnregistrements(); montrerFenetre() }
    @objc private func ouvrirFenetre() { montrerFenetre() }
    @objc private func voirOS() { NSWorkspace.shared.open(modele.adresseCockpit) }

    @objc private func quitter() {
        guard !modele.captureCarnet else {
            modele.revenirAuxEnregistrements()
            montrerFenetre()
            let alerte = NSAlert()
            alerte.messageText = "Un enregistrement est en cours."
            alerte.informativeText = "Terminez-le dans le carnet avant de quitter Autis, pour conserver le dernier morceau."
            alerte.addButton(withTitle: "Revenir à l’enregistrement")
            alerte.runModal()
            return
        }
        guard modele.enregistre else { NSApplication.shared.terminate(nil); return }
        modele.arreter()
        // L'envoi du dernier morceau et la clôture sont lancés : on laisse le temps de les finir.
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { NSApplication.shared.terminate(nil) }
    }
}
