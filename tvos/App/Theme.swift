import SwiftUI

// DESIGN.md's inks and type, sized for a TV across the room. tvOS always lays out on a
// 1920x1080 canvas, so sizes are fixed.

extension Color {
	static let table = Color(ink: 0x1B2B6B)
	static let tableRaised = Color(ink: 0x24387F)
	static let tableLine = Color(ink: 0x33479A)
	static let paper = Color(ink: 0xF5F2EA)
	static let paperShade = Color(ink: 0xE6E1D4)
	static let ink = Color(ink: 0x14183A)
	static let inkMuted = Color(ink: 0x4A4F6E)
	static let muted = Color(ink: 0xA9B4DA)
	static let risoPink = Color(ink: 0xFF48B0)
	static let risoBlue = Color(ink: 0x0078BF)
	static let risoYellow = Color(ink: 0xFFE800)
	static let nope = Color(ink: 0xFF6B5A)

	private init(ink hex: UInt32) {
		self.init(red: Double(hex >> 16) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
	}
}

extension Font {
	static func display(_ size: CGFloat) -> Font { .custom("PhuckingCards-Display", fixedSize: size) }
	static func card(_ size: CGFloat) -> Font { .custom("PhuckingCards-Card", fixedSize: size) }
	static func text(_ size: CGFloat) -> Font { .custom("PhuckingCards-Body", fixedSize: size) }
	static func strong(_ size: CGFloat) -> Font { .custom("PhuckingCards-BodyBold", fixedSize: size) }
	static func mono(_ size: CGFloat) -> Font { .custom("PhuckingCards-Mono", fixedSize: size) }
}

/// A small filled label: "HEADS UP", "NOPE", "WINNER".
struct Tag: View {
	let text: String
	var color = Color.risoYellow
	var size: CGFloat = 24

	var body: some View {
		Text(text)
			.font(.mono(size))
			.foregroundStyle(Color.ink)
			.padding(.horizontal, size * 0.5)
			.padding(.vertical, size * 0.15)
			.background(color, in: .rect(cornerRadius: 4))
			.fixedSize()
	}
}

/// A tag and a sentence, for notices and errors.
struct Notice: View {
	let tag: String
	var color = Color.risoYellow
	let message: String

	var body: some View {
		HStack(alignment: .firstTextBaseline, spacing: 16) {
			Tag(text: tag, color: color)
			Text(message).font(.text(30)).foregroundStyle(Color.paper)
		}
		.accessibilityElement(children: .combine)
	}
}

/// Pink for the one main action on a screen, paper for the rest. The focused button grows and
/// gets a ring, since blue on the blue table wouldn't show.
struct PosterButtonStyle: ButtonStyle {
	var isPrimary = false

	func makeBody(configuration: Configuration) -> some View {
		Label(configuration: configuration, isPrimary: isPrimary)
	}

	private struct Label: View {
		@Environment(\.isFocused) private var isFocused
		@Environment(\.isEnabled) private var isEnabled
		@Environment(\.accessibilityReduceMotion) private var reduceMotion
		let configuration: Configuration
		let isPrimary: Bool

		var body: some View {
			configuration.label
				.font(.strong(36))
				.foregroundStyle(Color.ink)
				.padding(.horizontal, 40)
				.frame(minHeight: 88)
				.background(isPrimary ? Color.risoPink : .paper, in: .rect(cornerRadius: 12))
				.padding(8)
				.overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(isFocused ? Color.risoYellow : .clear, lineWidth: 5) }
				.scaleEffect(configuration.isPressed ? 0.98 : isFocused ? 1.05 : 1)
				.opacity(isEnabled ? 1 : 0.45)
				.animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: isFocused)
		}
	}
}

/// The largest of `sizes` whose content fits the height it's given. Nothing scrolls or
/// truncates on a TV, so long text steps down instead.
struct FittingText<Content: View>: View {
	let sizes: [CGFloat]
	@ViewBuilder let content: (CGFloat) -> Content

	var body: some View {
		ViewThatFits(in: .vertical) {
			ForEach(sizes, id: \.self) { content($0) }
		}
	}
}

/// Rows in two columns, read down the first and then the second.
struct TwoColumns<Item, Row: View>: View {
	let items: [Item]
	@ViewBuilder let row: (Item) -> Row

	var body: some View {
		let half = (items.count + 1) / 2
		HStack(alignment: .top, spacing: 40) {
			column(items.prefix(half))
			column(items.dropFirst(half))
		}
	}

	private func column(_ part: ArraySlice<Item>) -> some View {
		VStack(alignment: .leading, spacing: 0) {
			ForEach(part.indices, id: \.self) { row(part[$0]) }
		}
		.frame(maxWidth: .infinity, alignment: .topLeading)
	}
}
