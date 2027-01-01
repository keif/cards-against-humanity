import Foundation
import Synchronization
import Testing
@testable import PartyKit

private let hello = #"0{"sid":"a","upgrades":[],"pingInterval":25000,"pingTimeout":60000,"maxPayload":1000000}"#
private let ask = #"42["watchParty","abc234"]"#

private func lobby(_ players: String...) -> String {
	let names = players.map { "\"\($0)\"" }.joined(separator: ",")
	return #"42["watchParty",{"exists":true,"players":[\#(names)],"hostName":null,"started":false,"round":null}]"#
}

@MainActor @Suite(.timeLimit(.minutes(1)))
struct PartyWatcherTests {
	/// Hands out the transports in order, then empty ones that never answer.
	private func watcher(_ transports: ScriptedTransport...) -> PartyWatcher {
		let queue = Mutex(transports)
		return PartyWatcher(
			open: { queue.withLock { $0.isEmpty ? ScriptedTransport() : $0.removeFirst() } },
			retryDelay: { _ in .zero }
		)
	}

	private func eventually(_ condition: () -> Bool) async throws {
		while !condition() { try await Task.sleep(for: .milliseconds(5)) }
	}

	@Test func `connects, asks for the party and shows it`() async throws {
		let server = ScriptedTransport(hello, #"40{"sid":"b"}"#, lobby("Ana"))
		let watcher = watcher(server)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { watcher.state != nil }
		#expect(watcher.state?.players == ["Ana"])
		#expect(watcher.isConnected)
		#expect(server.sent == ["40", ask])
		task.cancel()
	}

	@Test func `answers pings`() async throws {
		let server = ScriptedTransport(hello, "40{}", "2")
		let watcher = watcher(server)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { server.sent.count == 3 }
		#expect(server.sent.last == "3")
		task.cancel()
	}

	@Test(arguments: [#"42["newGameState"]"#, #"42["newLobbyState"]"#, #"42["gameStarted",{"partyCode":"abc234"}]"#])
	func `asks again when the party changes`(event: String) async throws {
		let server = ScriptedTransport(hello, "40{}", event)
		let watcher = watcher(server)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { server.sent.count == 3 }
		#expect(server.sent == ["40", ask, ask])
		task.cancel()
	}

	@Test func `keeps the table up while reconnecting, then asks again`() async throws {
		let first = ScriptedTransport(hello, "40{}", lobby("Ana"))
		let second = ScriptedTransport()
		let watcher = watcher(first, second)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { watcher.state != nil }
		first.close()
		try await eventually { !watcher.isConnected }
		#expect(watcher.state?.players == ["Ana"])
		[hello, "40{}", lobby("Ana", "Bo")].forEach(second.push)
		try await eventually { watcher.state?.players.count == 2 }
		#expect(second.sent == ["40", ask])
		task.cancel()
	}

	@Test func `reconnects when the server refuses or hangs up`() async throws {
		let refused = ScriptedTransport(hello, #"44{"message":"Rate limit exceeded"}"#)
		let hungUp = ScriptedTransport(hello, "40{}", "1")
		let good = ScriptedTransport(hello, "40{}", lobby("Ana"))
		let watcher = watcher(refused, hungUp, good)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { watcher.state != nil }
		#expect(refused.isClosed && hungUp.isClosed)
		task.cancel()
	}

	@Test func `counts failures until it gets through`() async throws {
		let watcher = watcher(ScriptedTransport("1"), ScriptedTransport("1"))
		let task = Task { await watcher.watch("abc234") }
		#expect(watcher.failures == 0)
		try await eventually { watcher.failures == 2 }
		#expect(watcher.state == nil)
		task.cancel()
	}

	@Test func `drops a connection that goes silent`() async throws {
		let silent = ScriptedTransport(#"0{"sid":"a","pingInterval":10,"pingTimeout":10}"#, "40{}")
		let good = ScriptedTransport(hello, "40{}", lobby("Ana"))
		let watcher = watcher(silent, good)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { watcher.state != nil }
		#expect(silent.isClosed)
		task.cancel()
	}

	@Test func `keeps the last table when an update can't be read`() async throws {
		let server = ScriptedTransport(hello, "40{}", lobby("Ana"), #"42["watchParty",{"exists":"maybe"}]"#, #"42["watchParty"]"#, "2")
		let watcher = watcher(server)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { server.sent.last == "3" }
		#expect(watcher.state?.players == ["Ana"])
		task.cancel()
	}

	@Test func `stops and hangs up when cancelled`() async throws {
		let server = ScriptedTransport(hello, "40{}")
		let watcher = watcher(server)
		let task = Task { await watcher.watch("abc234") }
		try await eventually { watcher.isConnected }
		task.cancel()
		await task.value
		#expect(server.isClosed)
		#expect(!watcher.isConnected)
	}

	@Test func `waits longer after each failure, up to a limit`() {
		#expect((Duration.seconds(1)...(.seconds(1.5))).contains(PartyWatcher.backoff(failures: 1)))
		#expect((Duration.seconds(4)...(.seconds(6))).contains(PartyWatcher.backoff(failures: 3)))
		#expect((Duration.seconds(5)...(.seconds(7.5))).contains(PartyWatcher.backoff(failures: 500)))
	}
}
