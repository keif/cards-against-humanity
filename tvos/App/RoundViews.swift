import PartyKit
import SwiftUI

/// Before judging: the prompt, who's judging, the countdown and how many answers are in.
struct PlayingView: View {
	let round: PublicRoundState
	let receivedAt: Date

	@Environment(\.accessibilityReduceMotion) private var reduceMotion

	var body: some View {
		HStack(spacing: 100) {
			if let prompt = round.QCard { PromptCard(card: prompt, size: .large) }
			VStack(alignment: .leading, spacing: 34) {
				Text(round.isVoting ? "Everyone plays, then everyone votes." : "\(round.judgeName ?? "Somebody") is judging.")
					.font(.display(76))
					.foregroundStyle(Color.paper)
				VStack(alignment: .leading, spacing: 0) {
					Text("\(round.answers.count)\(Text(" / \(round.answersExpected)").foregroundStyle(Color.muted))")
						.font(.mono(100))
						.foregroundStyle(Color.paper)
						.contentTransition(.numericText())
					Text("answers in").font(.text(34)).foregroundStyle(Color.muted)
				}
				.accessibilityElement(children: .ignore)
				.accessibilityLabel("\(round.answers.count) of \(round.answersExpected) answers in")
				slots
				Countdown(round: round, receivedAt: receivedAt, size: 50)
			}
			.frame(maxWidth: .infinity, alignment: .leading)
		}
	}

	private var slots: some View {
		LazyVGrid(columns: [GridItem(.adaptive(minimum: 54), spacing: 16)], alignment: .leading, spacing: 16) {
			ForEach(0..<max(round.answersExpected, 0), id: \.self) { index in
				if index < round.answers.count {
					RoundedRectangle(cornerRadius: 8).fill(Color.paper)
						.frame(width: 54, height: 70)
						.transition(.offset(y: -40).combined(with: .opacity))
				} else {
					RoundedRectangle(cornerRadius: 8).strokeBorder(Color.tableLine, style: .init(lineWidth: 3, dash: [8, 6])).frame(width: 54, height: 70)
				}
			}
		}
		.animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: round.answers.count)
		.accessibilityHidden(true)
	}
}

/// Judging or voting: every answer, numbered, with nobody's name on it.
struct JudgingView: View {
	let round: PublicRoundState
	let receivedAt: Date

	private var status: String {
		if round.phase == .eliminating { return "Vote out the worst answer\(round.eliminationRound.map { ", round \($0)" } ?? "")." }
		if round.enabledRules.godIsDead == true { return "Everyone votes for the best answer." }
		return "\(round.judgeName ?? "Somebody") is picking a winner."
	}

	var body: some View {
		let groups = round.answerGroups
		VStack(spacing: 34) {
			HStack(alignment: .top, spacing: 50) {
				if let prompt = round.QCard { PromptCard(card: prompt, size: .strip).frame(maxWidth: .infinity) }
				VStack(alignment: .leading, spacing: 12) {
					Text(status).font(.display(54)).foregroundStyle(Color.paper)
					Countdown(round: round, receivedAt: receivedAt, size: 38)
				}
				.frame(width: 560, alignment: .leading)
			}
			.fixedSize(horizontal: false, vertical: true)
			FittingText(sizes: sizes(for: groups.count)) { size in
				grid(groups, columns: groups.count > 12 ? 5 : groups.count > 6 ? 4 : 3, fontSize: size)
			}
			.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
		}
	}

	private func sizes(for count: Int) -> [CGFloat] {
		let largest: CGFloat = count > 12 ? 24 : count > 6 ? 36 : 56
		return [56, 48, 42, 36, 32, 28, 24, 22, 20, 18, 16].filter { $0 <= largest }
	}

	private func grid(_ groups: [[PublicCard]], columns: Int, fontSize: CGFloat) -> some View {
		Grid(horizontalSpacing: 20, verticalSpacing: 20) {
			ForEach(Array(stride(from: 0, to: groups.count, by: columns)), id: \.self) { start in
				GridRow {
					ForEach(start..<start + columns, id: \.self) { index in
						if index < groups.count {
							AnswerCard(cards: groups[index], number: index + 1, isOut: round.isEliminated(groups[index]), fontSize: fontSize)
						} else {
							Color.clear.gridCellUnsizedAxes(.vertical)
						}
					}
				}
			}
		}
		.fixedSize(horizontal: false, vertical: true)
	}
}

struct WinnerView: View {
	let round: PublicRoundState

	@Environment(\.accessibilityReduceMotion) private var reduceMotion
	@State private var isPrinted = false
	@State private var isStamped = false

	private var highlighted: [String] { round.gameWinners ?? round.winner.map { [$0] } ?? [] }

	var body: some View {
		HStack(alignment: .top, spacing: 80) {
			FittingText(sizes: (round.winningCards?.count ?? 0) > 1 ? [44, 38, 32, 28, 24, 20] : [60, 52, 44, 36]) { size in
				VStack(alignment: .leading, spacing: 44) {
					if let prompt = round.QCard { PromptCard(card: prompt, size: .small).fixedSize(horizontal: false, vertical: true) }
					// A round can end with nobody winning: the judge left, or no haikus came in.
					if let cards = round.winningCards, !cards.isEmpty { winningCard(cards, fontSize: size) }
					Text(round.winner.map { "\($0) wins the round." } ?? "Nobody won this round.")
						.font(.display(80))
						.minimumScaleFactor(0.5)
						.foregroundStyle(Color.paper)
				}
				.frame(maxWidth: .infinity, alignment: .leading)
			}
			results.frame(width: 700)
		}
		.padding(.top, 20)
		.frame(maxHeight: .infinity, alignment: .top)
		.onAppear(perform: reveal)
	}

	/// DESIGN.md's one authored moment: the card prints out of register, snaps into place, and
	/// gets its stamp.
	private func winningCard(_ cards: [PublicCard], fontSize: CGFloat) -> some View {
		AnswerCard(cards: cards, fontSize: fontSize, misprint: isPrinted ? 0 : 1)
			.frame(width: 760)
			.scaleEffect(isPrinted ? 1 : 0.97)
			.offset(y: isPrinted ? 0 : 16)
			.opacity(isPrinted ? 1 : 0)
			.overlay(alignment: .topTrailing) {
				Tag(text: "WINNER", size: 40)
					.scaleEffect(isStamped ? 1 : 1.6)
					.rotationEffect(.degrees(-3))
					.opacity(isStamped ? 1 : 0)
					.offset(x: 40, y: -52) // clear of the first line, even at the smallest size
			}
	}

	private func reveal() {
		guard !reduceMotion else {
			isPrinted = true
			isStamped = true
			return
		}
		withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.62)) { isPrinted = true }
		withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.3).delay(0.42)) { isStamped = true }
	}

	private var results: some View {
		VStack(alignment: .leading, spacing: 24) {
			if let headline = round.gameOverHeadline {
				Text(headline).font(.display(80)).minimumScaleFactor(0.5).foregroundStyle(Color.paper)
				Text(round.hostName.map { "\($0) can start a new game." } ?? "Game over.").font(.text(34)).foregroundStyle(Color.muted)
			} else {
				HStack(alignment: .firstTextBaseline, spacing: 16) {
					Text("Scores").font(.display(50)).foregroundStyle(Color.paper)
					Text("first to \(round.winningScore)").font(.text(30)).foregroundStyle(Color.muted)
				}
			}
			if let rankings = round.rankings, rankings.count > 1 {
				VStack(alignment: .leading, spacing: 8) {
					ForEach(rankings.indices, id: \.self) { index in
						Text("\(index + 1). \(rankings[index].name) \(Text("+\(rankings[index].points)").font(.mono(30)).foregroundStyle(Color.muted))")
							.font(.text(32))
							.foregroundStyle(Color.paper)
					}
				}
			}
			FittingText(sizes: [34, 29, 25, 21]) { size in
				TwoColumns(items: round.standings) { score($0, size: size) }
			}
			.frame(maxHeight: .infinity, alignment: .top)
		}
	}

	private func score(_ player: PlayerScore, size: CGFloat) -> some View {
		let isWinner = highlighted.contains(player.name)
		return HStack(alignment: .firstTextBaseline) {
			Text(player.name).font(isWinner ? .strong(size) : .text(size))
			Spacer()
			Text("\(player.score)").font(.mono(size))
		}
		.foregroundStyle(isWinner ? Color.risoYellow : .paper)
		.padding(.vertical, size * 0.25)
		.overlay(alignment: .bottom) { Rectangle().fill(Color.tableLine).frame(height: 2) }
		.accessibilityElement(children: .combine)
	}
}
