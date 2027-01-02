import AppKit
import SwiftUI
import VisioCore
import WebKit

// Le carnet servi par le Mac mini est identique sur le Mac et le téléphone : une seule
// implémentation de la relecture, des conflits, de l'envoi au second cerveau et du scribe.
struct VueCarnet: NSViewRepresentable {
    let pont: PontCarnet
    func makeNSView(context: Context) -> WKWebView { pont.vue }
    func updateNSView(_ vue: WKWebView, context: Context) {}
}

// Le lien entre l'application et son carnet : des ordres dans un sens, l'état de la page dans l'autre.
@MainActor
final class PontCarnet: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    enum Message {
        case pret
        case rubrique(String)
        case capture(Bool)
        case duree(Int)
        case scribe(Bool)
        /// La page a disparu, et avec elle ce qui s'y enregistrait ou s'y disait.
        case perdu
    }

    var surMessage: ((Message) -> Void)?
    /// Vrai quand la page suit les ordres ; avant, ils se perdraient.
    private(set) var pret = false
    private let adresse: URL

    init(adresse: URL) { self.adresse = adresse }

    lazy var vue: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        // Le raccourci n'est pas un appui dans la page : sans cela, le scribe répondrait sans voix.
        configuration.mediaTypesRequiringUserActionForPlayback = []
        for nom in ["autisPret", "autisRubrique", "autisCapture", "autisDuree", "autisScribe"] {
            configuration.userContentController.add(self, name: nom)
        }
        let vue = WKWebView(frame: .zero, configuration: configuration)
        vue.navigationDelegate = self
        vue.uiDelegate = self
        vue.load(URLRequest(url: adresse))
        return vue
    }()

    func envoyer(_ ordre: OrdreCarnet) {
        if pret { vue.evaluateJavaScript(ordre.javascript) }
    }

    func ouvrirReglages() { vue.evaluateJavaScript("window.dispatchEvent(new Event('autis-reglages'))") }

    /// Recharge la page qui n'a pas pu s'ouvrir, sans interrompre un chargement en cours.
    func reessayer() {
        if !pret, !vue.isLoading { vue.load(URLRequest(url: adresse)) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let url = message.frameInfo.request.url, memeOrigine(url) else { return }
        switch (message.name, message.body) {
        case ("autisPret", _):
            pret = true
            surMessage?(.pret)
        case ("autisRubrique", let valeur as String): surMessage?(.rubrique(valeur))
        case ("autisCapture", let active as Bool): surMessage?(.capture(active))
        case ("autisDuree", let secondes as Int): surMessage?(.duree(secondes))
        case ("autisScribe", let actif as Bool): surMessage?(.scribe(actif))
        default: break
        }
    }

    private func perdre() {
        pret = false
        surMessage?(.perdu)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { perdre() }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        perdre()
        webView.load(URLRequest(url: adresse))
    }

    private func memeOrigine(_ url: URL) -> Bool {
        url.scheme == adresse.scheme && url.host == adresse.host && url.port == adresse.port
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
        guard type == .microphone, origin.host == adresse.host,
              origin.protocol == adresse.scheme,
              (origin.port == 0 ? (origin.protocol == "https" ? 443 : 80) : origin.port) == (adresse.port ?? (adresse.scheme == "https" ? 443 : 80)) else {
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
            <p><a href="\(adresse.absoluteString)">Réessayer</a></p></html>
            """, baseURL: adresse)
    }
}
