import Foundation
import Testing
@testable import PartyKit

private let liveServer = ProcessInfo.processInfo.environment["PARTY_SERVER"].flatMap(URL.init(string:))

/// Against a real server: `PARTY_SERVER=http://localhost:8080 swift test --filter LiveServer`.
@MainActor @Suite(.enabled(if: liveServer != nil, "Set PARTY_SERVER to run these"), .timeLimit(.minutes(1)))
struct LiveServerTests {
	private func firstState(_ partyCode: String) async throws -> PublicGameState {
		let watcher = PartyWatcher(server: try #require(liveServer))
		let task = Task { await watcher.watch(partyCode) }
		defer { task.cancel() }
		while watcher.state == nil { try await Task.sleep(for: .milliseconds(20)) }
		return try #require(watcher.state)
	}

	@Test func `starts a party and finds its empty lobby`() async throws {
		let code = try await PartyService(server: try #require(liveServer)).createParty()
		let state = try await firstState(code)
		#expect(state.exists && state.players.isEmpty && state.round == nil)
	}

	@Test func `says when there's no such party`() async throws {
		#expect(try await firstState("no-such-party-here").exists == false)
	}
}
