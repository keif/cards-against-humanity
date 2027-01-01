import Foundation

/// A two-way stream of text frames. The app uses a web socket; tests use a scripted one.
protocol Transport: Sendable {
	func send(_ frame: String) async throws
	/// Throws once the connection is closed, from either end.
	func receive() async throws -> String
	func close()
}

struct WebSocketTransport: Transport {
	private let task: URLSessionWebSocketTask

	init(server: URL) {
		var address = URLComponents(url: server.appending(path: "socket.io/"), resolvingAgainstBaseURL: false)!
		address.scheme = server.scheme == "http" ? "ws" : "wss"
		address.queryItems = [URLQueryItem(name: "EIO", value: "4"), URLQueryItem(name: "transport", value: "websocket")]
		task = URLSession.shared.webSocketTask(with: address.url!)
		task.resume()
	}

	func send(_ frame: String) async throws { try await task.send(.string(frame)) }

	func receive() async throws -> String {
		switch try await task.receive() {
		case .string(let text): text
		case .data(let data): String(decoding: data, as: UTF8.self)
		@unknown default: ""
		}
	}

	func close() { task.cancel(with: .goingAway, reason: nil) }
}
