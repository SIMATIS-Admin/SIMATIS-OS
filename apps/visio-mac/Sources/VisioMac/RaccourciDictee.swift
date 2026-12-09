import Carbon
import Foundation

@MainActor
final class RaccourciDictee {
    private var raccourci: EventHotKeyRef?
    private var gestionnaire: EventHandlerRef?
    var action: (() -> Void)?

    init() {
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, evenement, contexte in
            guard let contexte else { return OSStatus(eventNotHandledErr) }
            let objet = Unmanaged<RaccourciDictee>.fromOpaque(contexte).takeUnretainedValue()
            Task { @MainActor in objet.action?() }
            return noErr
        }, 1, &type, Unmanaged.passUnretained(self).toOpaque(), &gestionnaire)
    }

    func configurer(_ choix: String) -> Bool {
        if let raccourci { UnregisterEventHotKey(raccourci) }
        raccourci = nil
        guard choix != "aucun" else { return true }
        let touche = choix == "d" ? kVK_ANSI_D : kVK_Space
        return RegisterEventHotKey(UInt32(touche), UInt32(controlKey | optionKey),
                                  EventHotKeyID(signature: 0x41555449, id: 1), GetApplicationEventTarget(), 0, &raccourci) == noErr
    }

    deinit {
        if let raccourci { UnregisterEventHotKey(raccourci) }
        if let gestionnaire { RemoveEventHandler(gestionnaire) }
    }
}
