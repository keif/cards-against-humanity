import PartyKit
import SwiftUI

struct StartScreen: View {
	let service: PartyService
	@Binding var partyCode: String?

	@AppStorage("lastParty") private var lastParty = ""
	@State private var isStarting = false
	@State private var isTyping = false
	@State private var typedCode = ""
	@State private var problem: String?

	var body: some View {
		HStack(spacing: 80) {
			VStack(alignment: .leading, spacing: 40) {
				Text("Everybody get your phones out.")
					.font(.display(120))
					.foregroundStyle(Color.paper)
				Text("The table goes on this TV. Your cards stay on your phones.")
					.font(.text(38))
					.foregroundStyle(Color.muted)
				buttons
				if let problem { Notice(tag: "NOPE", color: .nope, message: problem) }
			}
			.frame(maxWidth: .infinity, alignment: .leading)
			HStack(spacing: -200) {
				PromptCard(card: PublicCard(text: "What's that on the TV?"), size: .large)
					.rotationEffect(.degrees(-4))
				AnswerCard(cards: [PublicCard(text: "My friends' worst ideas.")], fontSize: 50)
					.frame(width: 420)
					.rotationEffect(.degrees(3))
					.offset(y: 160)
			}
			.scaleEffect(0.85)
			.frame(width: 700)
			.accessibilityHidden(true)
		}
		.frame(maxWidth: .infinity, maxHeight: .infinity)
		.background(Color.table.ignoresSafeArea())
		.alert("Party code", isPresented: $isTyping) {
			TextField("Party code", text: $typedCode)
				.textInputAutocapitalization(.never)
				.autocorrectionDisabled()
			Button("Join this party", action: join)
			Button("Cancel", role: .cancel) {}
		} message: {
			Text("Everyone in the party can see it in the lobby on their phone.")
		}
	}

	private var buttons: some View {
		VStack(alignment: .leading, spacing: 20) {
			// First, so a stray press of the back button mid-game is one click to undo.
			if !lastParty.isEmpty {
				Button("Back to \(lastParty)") { open(lastParty) }.buttonStyle(PosterButtonStyle())
			}
			Button(isStarting ? "Starting a party…" : "Start a party", action: start)
				.buttonStyle(PosterButtonStyle(isPrimary: true))
				.disabled(isStarting)
			Button("Join with a code") { typedCode = ""; isTyping = true }.buttonStyle(PosterButtonStyle())
		}
		.padding(.leading, -8) // the room each button leaves for its focus ring
		.focusSection()
	}

	private func open(_ code: String) {
		problem = nil
		lastParty = code
		partyCode = code
	}

	private func start() {
		isStarting = true
		problem = nil
		Task {
			defer { isStarting = false }
			do {
				let code = try await service.createParty()
				// They may have picked another party while this one was on its way.
				if partyCode == nil && !isTyping { open(code) }
			} catch PartyService.Failure.refused(status: 429) {
				problem = "Too many parties from here. Try again in a few minutes."
			} catch {
				problem = "Couldn't start a party. Check the Apple TV's internet connection and try again."
			}
		}
	}

	private func join() {
		if let code = PartyService.partyCode(from: typedCode) { open(code) } else { problem = "That isn't a party code. They're letters and numbers, like abc234." }
	}
}
