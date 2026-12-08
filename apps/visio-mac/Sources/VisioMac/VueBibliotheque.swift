import AppKit
import SwiftUI
import WebKit

// Le carnet servi par le Mac mini est identique sur le Mac et le téléphone : une seule
// implémentation de la relecture, des conflits et de l'envoi explicite au second cerveau.
struct VueBibliotheque: View {
    @ObservedObject var modele: Modele
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 16) {
                Button { modele.onglet = "dictee" } label: { Label("Dictée dans les apps", systemImage: "waveform") }
                Button { modele.onglet = "visio" } label: { Label("Visios", systemImage: "video") }
                Spacer()
                if modele.notesEnAttente > 0 {
                    Label("\(modele.notesEnAttente) note(s) sur ce Mac, en attente de connexion", systemImage: "icloud.and.arrow.up")
                        .font(.caption).foregroundStyle(AutisIdentite.secondaire)
                }
                Button { modele.onglet = "reglages" } label: { Label("Réglages", systemImage: "slider.horizontal.3") }
            }
            .disabled(modele.captureCarnet)
            .buttonStyle(.borderless).padding(.horizontal, 20).frame(minHeight: 44)
            Divider()
            CarnetWebAutis(url: modele.adresseNotes, surCapture: { modele.captureCarnet = $0 })
        }
        .background(AutisIdentite.surface)
    }
}

private struct CarnetWebAutis: NSViewRepresentable {
    let url: URL
    let surCapture: (Bool) -> Void
    func makeCoordinator() -> Coordinateur { Coordinateur(surCapture: surCapture) }
    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.add(context.coordinator, name: "autisCapture")
        let vue = WKWebView(frame: .zero, configuration: configuration)
        vue.navigationDelegate = context.coordinator
        vue.uiDelegate = context.coordinator
        context.coordinator.hote = url
        context.coordinator.demande = url
        vue.load(URLRequest(url: url))
        return vue
    }
    func updateNSView(_ vue: WKWebView, context: Context) {
        // Aucun rechargement au rythme des publications SwiftUI : il ferait perdre la saisie.
        guard context.coordinator.demande != url else { return }
        context.coordinator.demande = url
        context.coordinator.hote = url
        vue.load(URLRequest(url: url))
    }
    @MainActor final class Coordinateur: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let surCapture: (Bool) -> Void
        init(surCapture: @escaping (Bool) -> Void) { self.surCapture = surCapture }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "autisCapture", let url = message.frameInfo.request.url, memeOrigine(url),
                  let actif = message.body as? Bool else { return }
            surCapture(actif)
        }
        var hote: URL?
        var demande: URL?
        private func memeOrigine(_ url: URL) -> Bool {
            url.scheme == hote?.scheme && url.host == hote?.host && url.port == hote?.port
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { decisionHandler(.cancel); return }
            if memeOrigine(url) || url.absoluteString == "about:blank" { decisionHandler(.allow); return }
            if ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, ["https", "http"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
            return nil
        }
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            guard type == .microphone, origin.host == hote?.host,
                  origin.protocol == hote?.scheme,
                  (origin.port == 0 ? (origin.protocol == "https" ? 443 : 80) : origin.port) == (hote?.port ?? (hote?.scheme == "https" ? 443 : 80)) else {
                decisionHandler(.deny); return
            }
            decisionHandler(.prompt)
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            // Le carnet déjà chargé et ses brouillons restent gérés par son stockage local.
            guard (error as NSError).code != NSURLErrorCancelled else { return }
            webView.loadHTMLString("""
                <html lang="fr"><meta name="viewport" content="width=device-width"><style>
                body{font:17px -apple-system;padding:40px;color:#17324d;background:#f7f5ef;line-height:1.6}a{color:#0c376b}</style>
                <h1>Le Mac mini ne répond pas.</h1><p>Vérifiez Tailscale et votre connexion. Vos notes déjà sauvegardées sont conservées.</p>
                <p><a href="\(hote?.absoluteString ?? "")">Réessayer</a></p></html>
                """, baseURL: hote)
        }
    }
}
