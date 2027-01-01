import Foundation
import Synchronization
@testable import PartyKit

/// A server the test plays by hand.
final class ScriptedTransport: Transport {
	private struct Hangup: Error {}
	private let sentFrames = Mutex<[String]>([])
	private let closed = Mutex(false)
	private let incoming: AsyncStream<String>
	private let feed: AsyncStream<String>.Continuation

	init(_ frames: String...) {
		(incoming, feed) = AsyncStream.makeStream()
		frames.forEach { feed.yield($0) }
	}

	var sent: [String] { sentFrames.withLock { $0 } }
	var isClosed: Bool { closed.withLock { $0 } }

	func push(_ frame: String) { feed.yield(frame) }

	func send(_ frame: String) async throws { sentFrames.withLock { $0.append(frame) } }
	func receive() async throws -> String {
		for await frame in incoming { return frame }
		throw Hangup()
	}
	func close() {
		closed.withLock { $0 = true }
		feed.finish()
	}
}
