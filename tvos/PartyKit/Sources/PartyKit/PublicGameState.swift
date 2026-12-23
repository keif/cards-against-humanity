import Foundation

// The server's PublicGameState and PublicRoundState (server/src/models/types.ts): the table
// everyone can see, never a hand. Fields the TV doesn't show are left out.

public struct PublicCard: Decodable, Equatable, Sendable {
	public struct Owner: Decodable, Equatable, Sendable {
		public var pID: Int
	}

	public var id: Int?
	public var text: String?
	public var numAnswers: Int?
	public var owner: Owner?

	/// Card text as people read it. It arrives as HTML.
	public var plainText: String { text.map(CardText.plain) ?? "" }
}

public struct PlayerScore: Decodable, Equatable, Sendable, Identifiable {
	public var name: String
	public var score: Int
	public var pID: Int
	public var id: Int { pID }
}

public struct RoundRanking: Decodable, Equatable, Sendable {
	public var name: String
	public var points: Int
}

public struct EnabledRules: Decodable, Equatable, Sendable {
	public var godIsDead: Bool?
	public var survivalOfTheFittest: Bool?
}

public struct PublicRoundState: Decodable, Equatable, Sendable {
	/// Which screen the round is on.
	public enum Phase: Equatable, Sendable {
		case playing, judging, eliminating, winner
	}

	public var roundState: String?
	public var roundNum: Int?
	public var gameNum: Int
	public var QCard: PublicCard?
	public var judgeName: String?
	public var answers: [PublicCard]
	public var answersExpected: Int
	public var timeLeft: Double
	public var enabledRules: EnabledRules
	public var winningScore: Int
	public var notice: String?
	public var eliminatedCards: [Int]?
	public var eliminationRound: Int?
	public var rankings: [RoundRanking]?
	public var winner: String?
	public var winningCards: [PublicCard]?
	public var gameWinners: [String]?
	public var hostName: String?
	public var playerScores: [PlayerScore]

	public var phase: Phase {
		switch roundState {
		case "judge-selecting": .judging
		case "elimination-voting": .eliminating
		case "viewing-winner": .winner
		default: .playing
		}
	}

	/// The server's made-up "Make a Haiku." prompt, which ends the game (server/src/constants.ts).
	public var isFinalRound: Bool { QCard?.id == -999 }

	/// Nobody judges: the players vote instead.
	public var isVoting: Bool { enabledRules.godIsDead == true || enabledRules.survivalOfTheFittest == true }

	/// Each player's answer, ordered by its first card's ID as phones order them, so "Nº 3" on the
	/// TV is the third answer on every phone.
	public var answerGroups: [[PublicCard]] {
		var order: [Int] = []
		var groups: [Int: [PublicCard]] = [:]
		for (index, card) in answers.enumerated() {
			let key = card.owner?.pID ?? -(index + 1)
			if groups[key] == nil { order.append(key) }
			groups[key, default: []].append(card)
		}
		// The offset breaks ties: Swift's sort doesn't promise to keep equal elements in order.
		return order.compactMap { groups[$0] }.enumerated()
			.sorted { ($0.element[0].id ?? 0, $0.offset) < ($1.element[0].id ?? 0, $1.offset) }
			.map(\.element)
	}

	public var standings: [PlayerScore] {
		playerScores.sorted { ($1.score, $0.pID) < ($0.score, $1.pID) }
	}

	public func isEliminated(_ cards: [PublicCard]) -> Bool {
		cards.contains { card in card.id.map { eliminatedCards?.contains($0) == true } ?? false }
	}
}

public struct PublicGameState: Decodable, Equatable, Sendable {
	public var exists: Bool
	public var players: [String]
	public var hostName: String?
	public var started: Bool
	public var notice: String?
	public var deckTitle: String?
	/// Nil in the lobby, or while too few players are left to play.
	public var round: PublicRoundState?
}
