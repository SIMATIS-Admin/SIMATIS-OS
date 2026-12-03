import AppKit

// Une source unique pour le papyrus : toutes les tailles reprennent l'icône vectorielle exportée.
guard CommandLine.arguments.count > 2,
      let source = NSImage(contentsOfFile: CommandLine.arguments[2]) else {
    fatalError("Fournir le dossier iconset et l'icône Autis (PNG).")
}
let sortie = CommandLine.arguments[1]
try FileManager.default.createDirectory(atPath: sortie, withIntermediateDirectories: true)

func dessiner(_ taille: Int) -> Data {
    let t = CGFloat(taille)
    let image = NSImage(size: NSSize(width: t, height: t))
    image.lockFocus()
    NSGraphicsContext.current?.imageInterpolation = .high
    source.draw(in: NSRect(x: 0, y: 0, width: t, height: t), from: .zero,
                operation: .sourceOver, fraction: 1)
    image.unlockFocus()
    let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
    return rep.representation(using: .png, properties: [:])!
}

for (taille, echelle) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2),
                         (256, 1), (256, 2), (512, 1), (512, 2)] {
    let suffixe = echelle == 2 ? "@2x" : ""
    let nom = "icon_\(taille)x\(taille)\(suffixe).png"
    try dessiner(taille * echelle).write(to: URL(fileURLWithPath: "\(sortie)/\(nom)"))
}
print("Icône Autis : \(sortie)")
