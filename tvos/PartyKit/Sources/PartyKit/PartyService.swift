import Foundation

public struct PartyService: Sendable {
	public enum Failure: Error, Equatable {
		case refused(status: Int)
	}

	public let server: URL

	public init(server: URL) { self.server = server }

	/// Reserves a new party's code for an hour. The first player to join it is the host.
	public func createParty() async throws -> String {
		struct Reply: Decodable { var partyCode: String }
		var request = URLRequest(url: server.appending(path: "api/party"), timeoutInterval: 15)
		request.httpMethod = "POST"
		let (data, response) = try await URLSession.shared.data(for: request)
		let status = (response as? HTTPURLResponse)?.statusCode ?? 0
		guard status == 201 else { throw Failure.refused(status: status) }
		return try JSONDecoder().decode(Reply.self, from: data).partyCode
	}

	/// What a phone opens to join: the web app's invite link.
	public func joinURL(for partyCode: String) -> URL { server.appending(path: "join/\(partyCode)") }

	/// A typed code, or a pasted invite link's, as the server stores it. Nil if it can't be one
	/// (server InputValidator).
	public static func partyCode(from typed: String) -> String? {
		let link = typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().prefix { $0 != "?" && $0 != "#" }
		let code = String(link.split(separator: "/").last ?? "")
		return code.wholeMatch(of: /[a-z0-9_-]{1,20}/) == nil ? nil : code
	}
}
