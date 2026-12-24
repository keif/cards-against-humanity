import CoreImage.CIFilterBuiltins
import PartyKit
import SwiftUI

struct LobbyView: View {
	let state: PublicGameState
	let partyCode: String
	let joinURL: URL
	let joinAddress: String

	private var status: String {
		let needed = 3 - state.players.count
		if needed > 0 { return "Waiting for \(needed) more \(needed == 1 ? "player" : "players"). You need at least 3 to play." }
		return state.hostName.map { "\($0) can start the game." } ?? "Ready to start."
	}

	var body: some View {
		HStack(spacing: 70) {
			VStack(alignment: .leading, spacing: 36) {
				HStack(spacing: 44) {
					QRCode(url: joinURL).frame(width: 340, height: 340)
					Text("Point your phone's camera here.")
						.font(.display(76))
						.foregroundStyle(Color.paper)
				}
				VStack(alignment: .leading, spacing: 4) {
					Text("Or go to \(Text(joinAddress).font(.strong(40)).foregroundStyle(Color.paper)) and enter")
						.font(.text(40))
						.foregroundStyle(Color.muted)
					Text(partyCode)
						.font(.mono(170))
						.tracking(16)
						.lineLimit(1)
						.minimumScaleFactor(0.3)
						.foregroundStyle(Color.paper)
						.accessibilityLabel("Party code \(partyCode.map(String.init).joined(separator: " "))")
				}
				Text(status).font(.text(38)).foregroundStyle(Color.paper)
				if let notice = state.notice { Notice(tag: "HEADS UP", message: notice) }
			}
			.frame(maxWidth: .infinity, alignment: .leading)
			players.frame(width: 660)
		}
	}

	private var players: some View {
		VStack(alignment: .leading, spacing: 24) {
			Text(state.players.isEmpty ? "Nobody has joined yet" : "\(state.players.count) joined")
				.font(.display(50))
				.foregroundStyle(Color.paper)
			FittingText(sizes: [36, 30, 25, 21]) { size in
				TwoColumns(items: state.players) { name in
					Text(name).font(.text(size)).foregroundStyle(Color.paper).padding(.vertical, size * 0.18)
				}
			}
			.frame(maxHeight: .infinity, alignment: .top)
			if let deck = state.deckTitle {
				Text("Playing \(Text(deck).font(.strong(28)).foregroundStyle(Color.paper))").font(.text(28)).foregroundStyle(Color.muted)
			}
		}
		.padding(40)
		.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
		.background(Color.tableRaised, in: .rect(cornerRadius: 14))
		.overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.tableLine, lineWidth: 2) }
	}
}

/// Black on white with a blank margin, which scanners read best across a room.
struct QRCode: View {
	private let image: CGImage?

	init(url: URL) {
		let filter = CIFilter.qrCodeGenerator()
		filter.message = Data(url.absoluteString.utf8)
		filter.correctionLevel = "M"
		image = filter.outputImage.flatMap { CIContext().createCGImage($0, from: $0.extent) }
	}

	var body: some View {
		if let image {
			Image(decorative: image, scale: 1)
				.resizable()
				.interpolation(.none)
				.padding(24)
				.background(.white, in: .rect(cornerRadius: 14))
				.accessibilityHidden(true)
		}
	}
}
