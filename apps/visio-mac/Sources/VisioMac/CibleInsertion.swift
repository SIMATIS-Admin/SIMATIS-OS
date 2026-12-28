import AppKit
import ApplicationServices

// macOS n'accorde l'écriture dans les autres applications qu'à la demande de l'utilisateur, et ne
// prévient pas quand il change d'avis : on relit donc l'autorisation à chaque affichage.
@MainActor
enum AutorisationInsertion {
    private static var demandee = false
    static var accordee: Bool { AXIsProcessTrusted() }

    // Ouvre la demande de macOS, qui ajoute Autis à la liste Accessibilité.
    static func demander() {
        demandee = true
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    // Au raccourci : une seule fois par lancement, pour ne pas interrompre chaque dictée.
    static func demanderUneFois() {
        guard !accordee, !demandee else { return }
        demander()
    }
}

// On ne touche qu'au champ et à la sélection capturés au raccourci. Si l'utilisateur a changé
// de fenêtre ou de texte, le résultat reste dans Autis pour une copie manuelle.
@MainActor
final class CibleInsertion {
    private let element: AXUIElement
    private let pid: pid_t
    private let valeur: String
    private let plage: CFRange

    private init(element: AXUIElement, pid: pid_t, valeur: String, plage: CFRange) {
        self.element = element; self.pid = pid; self.valeur = valeur; self.plage = plage
    }

    private static func attribut(_ element: AXUIElement, _ nom: String) -> CFTypeRef? {
        var valeur: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, nom as CFString, &valeur) == .success else { return nil }
        return valeur
    }

    static func capturer() -> CibleInsertion? {
        guard AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication,
              app.processIdentifier != ProcessInfo.processInfo.processIdentifier else { return nil }
        let application = AXUIElementCreateApplication(app.processIdentifier)
        guard let brut = attribut(application, kAXFocusedUIElementAttribute), CFGetTypeID(brut) == AXUIElementGetTypeID() else { return nil }
        let element = brut as! AXUIElement
        guard attribut(element, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
              let valeur = attribut(element, kAXValueAttribute) as? String,
              let selection = attribut(element, kAXSelectedTextRangeAttribute), CFGetTypeID(selection) == AXValueGetTypeID() else { return nil }
        var plage = CFRange()
        guard AXValueGetValue(selection as! AXValue, .cfRange, &plage), plage.location >= 0,
              plage.location + plage.length <= (valeur as NSString).length else { return nil }
        return CibleInsertion(element: element, pid: app.processIdentifier, valeur: valeur, plage: plage)
    }

    func inserer(_ texte: String) -> Bool {
        guard AXIsProcessTrusted(), NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let actuel = Self.capturer(), CFEqual(actuel.element, element), actuel.valeur == valeur,
              actuel.plage.location == plage.location, actuel.plage.length == plage.length else { return false }
        let ns = valeur as NSString
        let avant = ns.substring(to: plage.location)
        let apres = ns.substring(from: plage.location + plage.length)
        let contenu = (avant.last.map { !$0.isWhitespace && !"([{«'’".contains($0) } == true ? " " : "")
            + texte.trimmingCharacters(in: .whitespacesAndNewlines)
            + (apres.first.map { !$0.isWhitespace && !".,;:!?)]}»".contains($0) } == true ? " " : "")
        var modifiable = DarwinBoolean(false)
        if AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &modifiable) == .success, modifiable.boolValue {
            return AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, contenu as CFString) == .success
        }
        // Le collage est nécessaire dans certains éditeurs web. Le presse-papiers initial est
        // restauré seulement si personne ne l'a changé entre-temps.
        guard let bas = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: true),
              let haut = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: false) else { return false }
        let presse = NSPasteboard.general
        let sauvegarde = (presse.pasteboardItems ?? []).map { item -> NSPasteboardItem in
            let copie = NSPasteboardItem()
            for type in item.types { if let data = item.data(forType: type) { copie.setData(data, forType: type) } }
            return copie
        }
        presse.clearContents()
        presse.setString(contenu, forType: .string)
        let version = presse.changeCount
        bas.flags = .maskCommand; haut.flags = .maskCommand
        bas.postToPid(pid); haut.postToPid(pid)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            guard presse.changeCount == version else { return }
            presse.clearContents()
            if !sauvegarde.isEmpty { presse.writeObjects(sauvegarde) }
        }
        return true
    }
}
