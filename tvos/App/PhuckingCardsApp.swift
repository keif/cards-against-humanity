import PartyKit
import SwiftUI

@main
struct PhuckingCardsApp: App {
	// Debug builds can point at another server and open a party at once, with launch arguments:
	// -server http://localhost:8080 -party abc234
	private static let service: PartyService = {
		#if DEBUG
		if let server = UserDefaults.standard.string(forKey: "server").flatMap(URL.init(string:)) { return PartyService(server: server) }
		#endif
		return PartyService(server: URL(string: "https://phuckingcards.com")!)
	}()

	@State private var partyCode: String? = {
		#if DEBUG
		UserDefaults.standard.string(forKey: "party")
		#else
		nil
		#endif
	}()

	var body: some Scene {
		WindowGroup {
			NavigationStack {
				StartScreen(service: Self.service, partyCode: $partyCode)
					.navigationDestination(item: $partyCode) { code in
						PartyScreen(service: Self.service, partyCode: code, leave: { partyCode = nil })
					}
			}
		}
	}
}
