import SwiftUI

@main
struct AutisApp: App {
    @StateObject private var modele = ModeleMobile()
    @Environment(\.scenePhase) private var scene
    var body: some Scene {
        WindowGroup {
            VueMobile(modele: modele)
                .tint(IdentiteMobile.action)
                .onChange(of: scene) { _, phase in
                    if phase == .background { modele.passerEnArrierePlan() }
                }
        }
    }
}
