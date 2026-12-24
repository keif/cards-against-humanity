import PartyKit
import SwiftUI

/// The shared table for one party. Nobody plays from here: it only watches.
struct PartyScreen: View {
	let service: PartyService
	let partyCode: String
	let leave: () -> Void

	@State private var watcher: PartyWatcher
	@AppStorage("lastParty") private var lastParty = ""

	init(service: PartyService, partyCode: String, leave: @escaping () -> Void) {
		self.service = service
		self.partyCode = partyCode
		self.leave = leave
		_watcher = State(initialValue: PartyWatcher(server: service.server))
	}

	private var joinAddress: String { "\(service.server.host() ?? "")/join" }

	var body: some View {
		VStack(spacing: 30) {
			header
			if watcher.state != nil && !watcher.isConnected {
				Notice(tag: "HOLD ON", message: "Reconnecting to the game.").frame(maxWidth: .infinity, alignment: .leading)
			} else if let round = watcher.state?.round, let notice = round.notice, round.phase != .winner {
				Notice(tag: "HEADS UP", message: notice).frame(maxWidth: .infinity, alignment: .leading)
			}
			content.frame(maxWidth: .infinity, maxHeight: .infinity)
		}
		.background(Color.table.ignoresSafeArea())
		.toolbar(.hidden, for: .navigationBar)
		.task(id: partyCode) { await watcher.watch(partyCode) }
		.task(id: watcher.receivedAt) { await stayAwake() }
		.onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
	}

	/// Keeps the TV on while the party is moving. A game everyone walked away from lets it sleep.
	private func stayAwake() async {
		UIApplication.shared.isIdleTimerDisabled = true
		try? await Task.sleep(for: .seconds(30 * 60))
		if !Task.isCancelled { UIApplication.shared.isIdleTimerDisabled = false }
	}

	private var header: some View {
		HStack(alignment: .firstTextBaseline) {
			Text(watcher.state?.round.map { $0.isFinalRound ? "Final round" : "Round \($0.roundNum ?? 1)" } ?? "Phucking Cards")
				.font(.display(38))
				.foregroundStyle(Color.paper)
			Spacer()
			// The lobby says this itself, a lot bigger.
			if watcher.state?.round != nil {
				Text("Join at \(Text(joinAddress).font(.strong(28)).foregroundStyle(Color.paper)) with code \(Text(partyCode).font(.mono(28)).foregroundStyle(Color.paper))")
					.font(.text(28))
					.foregroundStyle(Color.muted)
			}
		}
	}

	@ViewBuilder private var content: some View {
		if let state = watcher.state {
			if !state.exists {
				missing
			} else if !state.hasTVView {
				Text(state.game == "crazyEights" ? "This party is playing Crazy Eights, which has no TV view yet." : "This party is playing a game with no TV view yet.")
					.font(.text(46))
					.foregroundStyle(Color.paper)
			} else if let round = state.round {
				switch round.phase {
				case .playing: PlayingView(round: round, receivedAt: watcher.receivedAt)
				case .judging, .eliminating: JudgingView(round: round, receivedAt: watcher.receivedAt)
				// A new identity each round, so the winning card prints afresh.
				case .winner: WinnerView(round: round).id("\(round.gameNum)-\(round.roundNum ?? 0)")
				}
			} else {
				LobbyView(state: state, partyCode: partyCode, joinURL: service.joinURL(for: partyCode), joinAddress: joinAddress)
			}
		} else {
			Text(watcher.failures == 0 ? "Finding the party…" : "Can't reach \(service.server.host() ?? "the game"). Trying again.")
				.font(.text(46))
				.foregroundStyle(Color.muted)
		}
	}

	private var missing: some View {
		VStack(spacing: 50) {
			HStack(alignment: .firstTextBaseline, spacing: 20) {
				Tag(text: "NOPE", color: .nope, size: 32)
				Text("No party with the code \(Text(partyCode).font(.mono(46))).").font(.text(46)).foregroundStyle(Color.paper)
			}
			Button("Pick another party") {
				lastParty = ""
				leave()
			}
			.buttonStyle(PosterButtonStyle(isPrimary: true))
		}
	}
}

/// The seconds left, ticking down from the last update.
struct Countdown: View {
	let round: PublicRoundState
	let receivedAt: Date
	let size: CGFloat

	var body: some View {
		TimelineView(.periodic(from: receivedAt, by: 1)) { context in
			if let seconds = round.secondsLeft(after: context.date.timeIntervalSince(receivedAt)) {
				Text("\(seconds)s left").font(.mono(size)).foregroundStyle(Color.risoYellow)
			}
		}
	}
}
