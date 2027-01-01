import Foundation
import Observation
import os

/// Follows one party without a seat in it, through the server's `watchParty` event. Reconnects
/// for as long as it runs.
@MainActor @Observable
public final class PartyWatcher {
	/// The latest table. Kept while reconnecting, so the TV never goes blank mid-round.
	public private(set) var state: PublicGameState?
	/// When `state` arrived, for counting down from its `timeLeft`.
	public private(set) var receivedAt = Date.now
	public private(set) var isConnected = false
	/// Connections lost or refused in a row. 0 while the first one is still being made.
	public private(set) var failures = 0

	private let open: @Sendable () -> any Transport
	private let retryDelay: @Sendable (_ failures: Int) -> Duration
	private let log = Logger(subsystem: "com.fullybakedlabs.phuckingcards.tv", category: "party")

	public convenience init(server: URL) {
		self.init(open: { WebSocketTransport(server: server) }, retryDelay: Self.backoff)
	}

	init(open: @escaping @Sendable () -> any Transport, retryDelay: @escaping @Sendable (Int) -> Duration) {
		self.open = open
		self.retryDelay = retryDelay
	}

	/// 1, 2, 4, then 5 seconds, each up to half as long again so TVs don't all return at once
	/// after a deploy.
	nonisolated static func backoff(failures: Int) -> Duration {
		.seconds(min(5, pow(2, Double(failures - 1))) * .random(in: 1...1.5))
	}

	/// Runs until the surrounding task is cancelled.
	public func watch(_ partyCode: String) async {
		state = nil
		failures = 0
		while !Task.isCancelled {
			do {
				try await follow(partyCode)
			} catch {
				if !Task.isCancelled { log.notice("Connection lost: \(error.localizedDescription, privacy: .public)") }
			}
			failures += 1
			isConnected = false
			try? await Task.sleep(for: retryDelay(failures))
		}
	}

	private struct Closed: LocalizedError {
		var errorDescription: String?
	}

	/// One connection, from hello to hang-up.
	private func follow(_ partyCode: String) async throws {
		let transport = open()
		defer { transport.close() }
		try await withTaskCancellationHandler {
			let ask = try SocketIOPacket.event("watchParty", partyCode)
			var silenceLimit = Duration.seconds(20)
			while true {
				switch SocketIOPacket(try await next(from: transport, within: silenceLimit)) {
				case .open(let limit):
					silenceLimit = limit
					try await transport.send(SocketIOPacket.connect)
				case .ping:
					try await transport.send(SocketIOPacket.pong)
				case .connected:
					isConnected = true
					failures = 0
					// Asked on every connection: the server forgets who was watching when it restarts.
					try await transport.send(ask)
				case .event("watchParty", let payload?):
					receive(payload)
				case .event("newGameState", _), .event("newLobbyState", _), .event("gameStarted", _):
					try await transport.send(ask)
				case .refused(let reason):
					throw Closed(errorDescription: reason)
				case .close, .disconnected:
					throw Closed(errorDescription: "The server hung up")
				case .event, .ignored:
					break
				}
			}
		} onCancel: {
			transport.close()
		}
	}

	/// A dead connection can stay silent forever, so silence past the limit closes it.
	private func next(from transport: any Transport, within limit: Duration) async throws -> String {
		let watchdog = Task {
			try await Task.sleep(for: limit)
			transport.close()
		}
		defer { watchdog.cancel() }
		return try await transport.receive()
	}

	private func receive(_ payload: Data) {
		do {
			let latest = try JSONDecoder().decode(PublicGameState.self, from: payload)
			receivedAt = .now
			state = latest
		} catch {
			// Keep showing the last table: a newer server may have changed something.
			log.error("Unreadable party state: \(String(describing: error), privacy: .public)")
		}
	}
}
