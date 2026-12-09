// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "AutisMobileCore",
    platforms: [.iOS(.v17), .macOS(.v15)],
    products: [.library(name: "AutisMobileCore", targets: ["AutisMobileCore"])],
    targets: [
        .target(name: "AutisMobileCore"),
        .testTarget(name: "AutisMobileCoreTests", dependencies: ["AutisMobileCore"]),
    ],
    swiftLanguageModes: [.v5]
)
