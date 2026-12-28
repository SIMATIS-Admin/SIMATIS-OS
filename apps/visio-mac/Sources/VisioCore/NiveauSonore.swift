import AVFoundation
import Foundation

// Bas de l'échelle affichée : le souffle d'une pièce calme.
private let plancherDB = -60.0
// Plus bas que tout micro ouvert (-90 dB) : il est coupé ou débranché.
private let silence = 1e-9
// Un micro ouvert ne vaut jamais 0, réservé au vrai silence.
private let souffle = 0.01

/// Niveau d'un tampon, de 0 (aucun son) à 1.
public func niveauSonore(_ tampon: AVAudioPCMBuffer) -> Double {
    let images = Int(tampon.frameLength)
    guard images > 0 else { return 0 }
    // Un canal suffit pour un témoin ; entrelacé, le pas saute les autres.
    var somme = 0.0
    if let flottants = tampon.floatChannelData {
        for i in 0..<images { let v = Double(flottants[0][i * tampon.stride]); somme += v * v }
    } else if let entiers = tampon.int16ChannelData {
        for i in 0..<images { let v = Double(entiers[0][i * tampon.stride]) / 32_768; somme += v * v }
    } else { return 0 }
    let puissance = somme / Double(images)
    guard puissance >= silence else { return 0 }
    return min(1, max(souffle, 1 - 10 * log10(puissance) / plancherDB))
}

/// Dernier niveau de chaque piste : écrit par le fil audio, lu par la fenêtre.
public final class JaugeNiveau: @unchecked Sendable {
    private let verrou = NSLock()
    private var depart = Date()
    private var mesures: [Piste: (niveau: Double, date: Date)] = [:]
    private var derniersSons: [Piste: Date] = [:]

    public init() {}

    public func demarrer(maintenant: Date = Date()) {
        verrou.withLock {
            depart = maintenant
            mesures = [:]
            derniersSons = [:]
        }
    }

    public func noter(_ tampon: AVAudioPCMBuffer, piste: Piste, maintenant: Date = Date()) {
        let niveau = niveauSonore(tampon)
        verrou.withLock {
            mesures[piste] = (niveau, maintenant)
            if niveau > 0 { derniersSons[piste] = maintenant }
        }
    }

    /// 0 quand plus rien n'arrive : une valeur figée ferait croire que la capture continue.
    public func niveau(_ piste: Piste, maintenant: Date = Date()) -> Double {
        verrou.withLock {
            guard let m = mesures[piste], maintenant.timeIntervalSince(m.date) < 1 else { return 0 }
            return m.niveau
        }
    }

    public func muetteDepuis(_ piste: Piste, maintenant: Date = Date()) -> TimeInterval {
        verrou.withLock { maintenant.timeIntervalSince(derniersSons[piste] ?? depart) }
    }
}

public func chrono(_ secondes: Int) -> String {
    let s = max(0, secondes)
    let reste = String(format: "%02d:%02d", s / 60 % 60, s % 60)
    return s >= 3_600 ? "\(s / 3_600):\(reste)" : reste
}
