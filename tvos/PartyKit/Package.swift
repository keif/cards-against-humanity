// swift-tools-version: 6.2
import PackageDescription

// Everything in the TV app that isn't a view. It also builds for macOS, so `swift test` runs
// without a simulator.
let package = Package(
	name: "PartyKit",
	platforms: [.tvOS(.v18), .macOS(.v15)],
	products: [.library(name: "PartyKit", targets: ["PartyKit"])],
	targets: [
		.target(name: "PartyKit"),
		.testTarget(name: "PartyKitTests", dependencies: ["PartyKit"]),
	]
)
