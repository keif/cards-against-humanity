// One line of text: zero-width spaces (word breaks in Thai and others) and text-direction overrides
// are invisible, so they go; control characters become spaces, then runs of spaces collapse.
// Joiners stay, since emoji and some scripts need them.
export const cleanLine = (text: string): string =>
	text.replace(/[\u200b\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
