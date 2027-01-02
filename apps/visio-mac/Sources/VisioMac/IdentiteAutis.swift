import AppKit
import SwiftUI

// L'identité reste dans la couche de présentation ; les captures et les échanges avec l'OS
// gardent leurs identifiants historiques, notamment pour conserver les autorisations macOS.
enum AutisIdentite {
    static let nom = "Autis"
    static let tailleMin = NSSize(width: 980, height: 600)
    /// « Enregistrements » y tient sur une ligne.
    static let largeurNavigation: CGFloat = 120
    static let corps = Font.system(size: 16)
    static let detail = Font.system(size: 14)
    static let legende = Font.system(size: 12)
    static let marine = Color(red: 12 / 255, green: 55 / 255, blue: 107 / 255)
    static let menthe = Color(red: 159 / 255, green: 247 / 255, blue: 232 / 255)
    static let fond = adaptatif(0xF7F5EF, 0x101D2D)
    static let surface = adaptatif(0xFFFFFF, 0x192C42)
    static let texte = adaptatif(0x17324D, 0xE9F2FC)
    static let secondaire = adaptatif(0x526579, 0xACC0D3)
    static let bordure = adaptatif(0xD8E1E6, 0x344B63)
    static let action = adaptatif(0x0C376B, 0x9FF7E8)
    static let succes = adaptatif(0x1B6B5E, 0x9FF7E8)
    static let fondSucces = adaptatif(0xE8F7F2, 0x163E37)
    static let danger = adaptatif(0xB42332, 0xFFB4B9)
    static let fondDanger = adaptatif(0xFFF0F1, 0x48222C)

    private static func adaptatif(_ clair: Int, _ sombre: Int) -> Color {
        Color(nsColor: NSColor(name: nil) { apparence in
            let valeur = apparence.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? sombre : clair
            return NSColor(srgbRed: CGFloat((valeur >> 16) & 255) / 255,
                           green: CGFloat((valeur >> 8) & 255) / 255,
                           blue: CGFloat(valeur & 255) / 255, alpha: 1)
        })
    }

    static func image(_ nom: String) -> NSImage? {
        guard let chemin = Bundle.main.path(forResource: nom, ofType: "png") else { return nil }
        return NSImage(contentsOfFile: chemin)
    }
}

struct AutisLogo: View {
    var body: some View {
        Group {
            if let image = AutisIdentite.image("autis-logo-horizontal-inverse") {
                Image(nsImage: image).resizable().scaledToFit()
            } else {
                HStack(spacing: 10) {
                    AutisPapyrus().stroke(.white, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                        .frame(width: 35, height: 35)
                    Text("autis").font(.system(size: 35, weight: .bold, design: .rounded)).foregroundStyle(.white)
                }
            }
        }
        .accessibilityLabel("Autis")
    }
}

struct AutisPapyrus: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 6, y: 4)); p.addLine(to: CGPoint(x: 18, y: 4))
        p.addQuadCurve(to: CGPoint(x: 20, y: 7), control: CGPoint(x: 21, y: 4))
        p.addLine(to: CGPoint(x: 18, y: 19)); p.addLine(to: CGPoint(x: 6, y: 19))
        p.addQuadCurve(to: CGPoint(x: 4, y: 16), control: CGPoint(x: 3, y: 19))
        p.addLine(to: CGPoint(x: 6, y: 7)); p.addLine(to: CGPoint(x: 4, y: 7))
        p.addQuadCurve(to: CGPoint(x: 3, y: 5), control: CGPoint(x: 2, y: 7))
        p.addQuadCurve(to: CGPoint(x: 6, y: 4), control: CGPoint(x: 4, y: 3))
        p.addLine(to: CGPoint(x: 6, y: 7))
        p.move(to: CGPoint(x: 6, y: 16)); p.addLine(to: CGPoint(x: 19, y: 16))
        p.addQuadCurve(to: CGPoint(x: 21, y: 19), control: CGPoint(x: 22, y: 16))
        p.addLine(to: CGPoint(x: 6, y: 19))
        p.move(to: CGPoint(x: 9, y: 10)); p.addLine(to: CGPoint(x: 16, y: 10))
        p.move(to: CGPoint(x: 8, y: 13)); p.addLine(to: CGPoint(x: 14, y: 13))
        return p.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY)))
    }
}

struct AutisLotus: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 12, y: 4))
        p.addCurve(to: CGPoint(x: 12, y: 16), control1: CGPoint(x: 8, y: 8), control2: CGPoint(x: 8, y: 12))
        p.addCurve(to: CGPoint(x: 12, y: 4), control1: CGPoint(x: 16, y: 12), control2: CGPoint(x: 16, y: 8))
        p.move(to: CGPoint(x: 9, y: 10))
        p.addCurve(to: CGPoint(x: 3, y: 8), control1: CGPoint(x: 7, y: 8), control2: CGPoint(x: 5, y: 8))
        p.addCurve(to: CGPoint(x: 12, y: 17), control1: CGPoint(x: 3, y: 13), control2: CGPoint(x: 6, y: 17))
        p.addCurve(to: CGPoint(x: 21, y: 8), control1: CGPoint(x: 18, y: 17), control2: CGPoint(x: 21, y: 13))
        p.addCurve(to: CGPoint(x: 15, y: 10), control1: CGPoint(x: 19, y: 8), control2: CGPoint(x: 17, y: 8))
        p.move(to: CGPoint(x: 3, y: 21))
        p.addQuadCurve(to: CGPoint(x: 12, y: 21), control: CGPoint(x: 7.5, y: 18))
        p.addQuadCurve(to: CGPoint(x: 21, y: 21), control: CGPoint(x: 16.5, y: 18))
        return p.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY)))
    }
}

struct AutisNil: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let periode: CGFloat = 40
        for rang in 0..<2 {
            let y = CGFloat(rang) * 5 + 2
            p.move(to: CGPoint(x: 0, y: y))
            var x: CGFloat = 0
            while x < rect.width {
                p.addCurve(to: CGPoint(x: x + periode, y: y),
                           control1: CGPoint(x: x + 10, y: y - 5),
                           control2: CGPoint(x: x + 30, y: y + 5))
                x += periode
            }
        }
        return p
    }
}


struct EntetePageAutis: View {
    let titre: String
    let sousTitre: String
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(titre).font(.system(size: 28, weight: .semibold)).accessibilityAddTraits(.isHeader)
            Text(sousTitre).font(AutisIdentite.corps).foregroundStyle(AutisIdentite.secondaire)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct BoutonAutis: ButtonStyle {
    var principal = false
    var destructif = false
    @Environment(\.isEnabled) private var actif
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(AutisIdentite.detail.weight(principal ? .semibold : .regular))
            .padding(.horizontal, 14).frame(minHeight: 44)
            .foregroundStyle(principal ? Color.white : AutisIdentite.texte)
            .background(principal ? (destructif ? Color(red: 180 / 255, green: 35 / 255, blue: 50 / 255) : AutisIdentite.marine) : AutisIdentite.surface,
                        in: RoundedRectangle(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(principal ? .clear : AutisIdentite.bordure) }
            .opacity(!actif ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}
