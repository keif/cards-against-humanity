import PartyKit
import SwiftUI

private struct CardStock: ViewModifier {
	let color: Color

	func body(content: Content) -> some View {
		content
			.foregroundStyle(Color.ink)
			.background {
				RoundedRectangle(cornerRadius: 14)
					.fill(color)
					.shadow(color: .black.opacity(0.35), radius: 0, y: 5)
					.shadow(color: .black.opacity(0.3), radius: 14, y: 12)
			}
	}
}

/// The pink prompt card.
struct PromptCard: View {
	enum Size { case large, small, strip }

	let card: PublicCard
	let size: Size

	private var fontSize: CGFloat { size == .large ? 50 : 32 }

	var body: some View {
		VStack(alignment: .leading, spacing: 20) {
			Text(card.plainText.replacing("_", with: "__________"))
				.font(.card(fontSize))
				.minimumScaleFactor(0.5)
				.frame(maxWidth: .infinity, alignment: .leading)
			if size != .strip {
				Spacer(minLength: 0)
				Text("PHUCKING CARDS")
					.font(.mono(size == .large ? 22 : 18))
					.opacity(0.7)
					.accessibilityHidden(true)
			}
		}
		.padding(size == .large ? 38 : 24)
		.frame(width: size == .large ? 560 : size == .small ? 760 : nil)
		.frame(minHeight: size == .large ? 740 : size == .small ? 220 : nil)
		.modifier(CardStock(color: .risoPink))
		.overlay(alignment: .topTrailing) {
			if let picks = card.numAnswers, picks > 1 {
				Text("PICK \(picks)")
					.font(.mono(24))
					.foregroundStyle(Color.risoYellow)
					.padding(.horizontal, 14)
					.padding(.vertical, 6)
					.background(Color.ink, in: .rect(cornerRadius: 4))
					.offset(x: 16, y: -20)
			}
		}
	}
}

/// One player's answer on paper: one card, or a Pick 2 or 3 as numbered lines.
struct AnswerCard: View {
	let cards: [PublicCard]
	var number: Int?
	var isOut = false
	let fontSize: CGFloat
	/// How far out of register the inks are, from 1 (just printed) to 0.
	var misprint: CGFloat = 0

	var body: some View {
		VStack(alignment: .leading, spacing: fontSize * 0.4) {
			ForEach(cards.indices, id: \.self) { index in
				if index > 0 { Rectangle().fill(Color.paperShade).frame(height: 3) }
				HStack(alignment: .firstTextBaseline, spacing: fontSize * 0.35) {
					if cards.count > 1 { Text("\(index + 1).").font(.mono(fontSize * 0.85)).foregroundStyle(Color.inkMuted) }
					Text(cards[index].plainText)
						.font(.card(fontSize))
						.fixedSize(horizontal: false, vertical: true)
						.shadow(color: .risoPink.opacity(misprint * 0.9), radius: 0, x: -9 * misprint, y: 5 * misprint)
						.shadow(color: .risoBlue.opacity(misprint * 0.8), radius: 0, x: 7 * misprint, y: -5 * misprint)
				}
			}
			if let number {
				Spacer(minLength: 0)
				Text("Nº \(number)").font(.mono(18)).opacity(0.7)
			}
		}
		.padding(fontSize * 0.6)
		.frame(maxWidth: .infinity, maxHeight: number == nil ? nil : .infinity, alignment: .topLeading)
		.modifier(CardStock(color: .paper))
		.opacity(isOut ? 0.4 : 1)
		// Over the faded card, not part of it, so the word stays readable.
		.overlay(alignment: .bottomTrailing) { if isOut { Tag(text: "OUT", color: .nope).padding(16) } }
		.accessibilityElement(children: .combine)
	}
}
