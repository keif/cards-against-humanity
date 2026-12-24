import Foundation
import Testing
@testable import PartyKit

struct GameStateTests {
	private func round(_ extra: String = "") throws -> PublicRoundState {
		try JSONDecoder().decode(PublicRoundState.self, from: Data(#"""
		{"gameNum":1,"judgeName":null,"answers":[],"answersExpected":0,"timeLeft":0,"enabledRules":{},
		 "winningScore":10,"gameWinners":null,"hostName":null,"playerScores":[]\#(extra)}
		"""#.utf8))
	}

	private func card(_ id: Int?, by pID: Int?) -> PublicCard {
		PublicCard(id: id, text: "x", owner: pID.map { .init(pID: $0) })
	}

	@Test func `reads a round with every optional field missing`() throws {
		let round = try round()
		#expect(round.phase == .playing)
		#expect(!round.isVoting && !round.isFinalRound)
		#expect(round.answerGroups.isEmpty)
	}

	@Test(arguments: [(#","game":"crazyEights""#, false), (#","game":"prompts""#, true), (#","game":"something-new""#, false), ("", true)])
	func `only shows the original game, which a party with no game yet will play`(extra: String, shown: Bool) throws {
		let state = try JSONDecoder().decode(PublicGameState.self, from: Data(#"{"exists":true,"players":[],"started":false\#(extra)}"#.utf8))
		#expect(state.hasTVView == shown)
	}

	@Test(arguments: [
		("player-selecting", PublicRoundState.Phase.playing), ("judge-selecting", .judging),
		("elimination-voting", .eliminating), ("viewing-winner", .winner), ("something-new", .playing),
	])
	func `knows which screen a round is on`(state: String, phase: PublicRoundState.Phase) throws {
		#expect(try round(#","roundState":"\#(state)""#).phase == phase)
	}

	@Test func `groups a Pick 2 by player and orders answers as phones do`() throws {
		var round = try round()
		round.answers = [card(30, by: 1), card(5, by: 1), card(20, by: 2), card(10, by: 3)]
		#expect(round.answerGroups.map { $0.map(\.id) } == [[10], [20], [30, 5]])
	}

	@Test func `keeps blank answers apart before judging`() throws {
		var round = try round()
		round.answers = [PublicCard(), PublicCard()]
		#expect(round.answerGroups.count == 2)
	}

	@Test func `ranks scores, ties by seat`() throws {
		var round = try round()
		round.playerScores = [.init(name: "C", score: 1, pID: 3), .init(name: "A", score: 1, pID: 1), .init(name: "B", score: 4, pID: 2)]
		#expect(round.standings.map(\.name) == ["B", "A", "C"])
	}

	@Test func `marks answers that were voted out`() throws {
		var round = try round(#","eliminatedCards":[7]"#)
		#expect(round.isEliminated([card(1, by: 1), card(7, by: 1)]))
		#expect(!round.isEliminated([card(nil, by: nil)]))
		round.eliminatedCards = nil
		#expect(!round.isEliminated([card(7, by: 1)]))
	}

	@Test(arguments: [
		(nil, nil), ([], nil), (["Ana"], "Ana wins the game!"),
		(["Ana", "Bo"], "Ana and Bo tie!"), (["Ana", "Bo", "Cy"], "Ana, Bo and Cy tie!"),
	] as [([String]?, String?)])
	func `names who won the game`(winners: [String]?, headline: String?) throws {
		var round = try round()
		round.gameWinners = winners
		#expect(round.gameOverHeadline == headline)
	}

	@Test(arguments: [(30.0, 0.0, 30), (30, 0.4, 30), (30, 1, 29), (30, -5, 30), (30, 30, nil), (30, 99, nil), (0, 0, nil)] as [(Double, Double, Int?)])
	func `counts down from when the update arrived`(timeLeft: Double, elapsed: Double, shown: Int?) throws {
		var round = try round()
		round.timeLeft = timeLeft
		#expect(round.secondsLeft(after: elapsed) == shown)
	}

	@Test(arguments: [
		("Bees?", "Bees?"), ("", ""), ("Post-it&reg; &#34;notes&#34;", "Post-it® \"notes\""),
		("one<br>two<BR/>three", "one\ntwo\nthree"), ("<i>Really</i> &Uuml;ber", "Really Über"),
		("I <3 you & a < b", "I <3 you & a < b"), ("&amp;lt;", "&lt;"), ("&lt;script&gt;", "<script>"),
		("&#x27;hi&#x27;", "'hi'"), ("&nonsense; &#1114112;", "&nonsense; &#1114112;"),
		("<img src=x onerror=alert(1)>boo", "boo"),
	])
	func `shows card HTML as plain text`(html: String, text: String) {
		#expect(PublicCard(text: html).plainText == text)
	}

	@Test(arguments: [
		(" ABC234 ", "abc234"), ("game_1-b", "game_1-b"), ("https://phuckingcards.com/join/abc234", "abc234"),
		("phuckingcards.com/join/ABC234/?x=1#top", "abc234"), ("", nil), ("/", nil), ("?", nil), ("two words", nil),
		("https://phuckingcards.com", nil), ("a&b", nil), ("012345678901234567890", nil),
	])
	func `tidies a typed code or a pasted invite link`(typed: String, code: String?) {
		#expect(PartyService.partyCode(from: typed) == code)
	}
}

struct SocketIOPacketTests {
	@Test(arguments: ["", "4", "9", "42", "42{}", "42[]", "42[7]", "0nope", "451-[\"x\"]", "🎉"])
	func `ignores frames it can't use`(frame: String) {
		#expect(SocketIOPacket(frame) == .ignored)
	}

	@Test func `escapes what it sends`() throws {
		#expect(try SocketIOPacket.event("watchParty", #"a"b"#) == #"42["watchParty","a\"b"]"#)
	}
}
