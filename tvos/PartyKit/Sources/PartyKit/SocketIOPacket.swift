import Foundation

/// One text frame from a Socket.IO 4 server (Engine.IO protocol 4), as far as a watcher needs it:
/// the default namespace, no binary and no acknowledgements.
/// https://socket.io/docs/v4/engine-io-protocol/ and https://socket.io/docs/v4/socket-io-protocol/
enum SocketIOPacket: Equatable {
	/// The server's hello, with how long to wait for its next ping before giving up on it.
	case open(silenceLimit: Duration)
	case ping
	case close
	case connected
	case disconnected
	case refused(reason: String)
	/// `payload` is the first argument, still as JSON. Nil when the event has none.
	case event(name: String, payload: Data?)
	case ignored

	static let connect = "40"
	static let pong = "3"

	static func event(_ name: String, _ argument: String) throws -> String {
		"42" + String(decoding: try JSONEncoder().encode([name, argument]), as: UTF8.self)
	}

	init(_ frame: String) {
		let body = frame.dropFirst()
		switch frame.first {
		case "0":
			struct Handshake: Decodable { var pingInterval: Int; var pingTimeout: Int }
			guard let hello = try? JSONDecoder().decode(Handshake.self, from: Data(body.utf8)) else { self = .ignored; return }
			self = .open(silenceLimit: .milliseconds(hello.pingInterval + hello.pingTimeout))
		case "1": self = .close
		case "2": self = .ping
		case "4": self = Self.message(body)
		default: self = .ignored
		}
	}

	private static func message(_ body: Substring) -> SocketIOPacket {
		let json = Data(body.dropFirst().utf8)
		switch body.first {
		case "0": return .connected
		case "1": return .disconnected
		case "2":
			guard let list = try? JSONSerialization.jsonObject(with: json) as? [Any], let name = list.first as? String else { return .ignored }
			let payload = list.dropFirst().first.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: .fragmentsAllowed) }
			return .event(name: name, payload: payload)
		case "4":
			struct Refusal: Decodable { var message: String }
			return .refused(reason: (try? JSONDecoder().decode(Refusal.self, from: json))?.message ?? "Refused")
		default: return .ignored
		}
	}
}
