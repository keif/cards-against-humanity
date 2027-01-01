import Foundation

/// Card text is stored as HTML: the odd tag, and entities like `&trade;`. tvOS has no HTML
/// parser, so this handles what the decks use. Anything it doesn't know is left as written.
enum CardText {
	private static let named = [
		"amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": "\u{A0}",
		"trade": "™", "copy": "©", "reg": "®", "middot": "·", "Uuml": "Ü", "uuml": "ü",
		"eacute": "é", "hellip": "…", "ndash": "–", "mdash": "—",
		"lsquo": "‘", "rsquo": "’", "ldquo": "“", "rdquo": "”",
	]

	static func plain(_ html: String) -> String {
		html
			.replacing(/<br\s*\/?>/.ignoresCase(), with: "\n")
			// A tag starts with a letter, so "<3" and "a < b" survive.
			.replacing(/<\/?[a-zA-Z][^<>]*>/, with: "")
			// Last, and in one pass, so an escaped "&lt;b&gt;" stays text and "&amp;lt;" stays "&lt;".
			.replacing(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/) { match in
				let code = match.1.flatMap { UInt32($0) } ?? match.2.flatMap { UInt32($0, radix: 16) }
				let decoded = code.flatMap(Unicode.Scalar.init).map(String.init) ?? match.3.flatMap { named[String($0)] }
				return decoded ?? String(match.0)
			}
	}
}
