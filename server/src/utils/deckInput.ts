import { displayLength, MAX_COMMUNITY_ANSWER_LENGTH, MAX_COMMUNITY_PROMPT_LENGTH } from '@/services/cardService';

export const MAX_DECK_TITLE_LENGTH = 60;
export const MAX_DECK_CARDS = 300;
export const MAX_PROMPT_BLANKS = 3;
export const REPORT_REASONS = ['illegal', 'personal_info', 'copyright', 'harassment', 'other'] as const;
export const MAX_REPORT_DETAILS_LENGTH = 300;

export interface DeckInput {
	title: string;
	prompts: string[]; // each blank is a single underscore
	answers: string[];
}

export interface DeckReport {
	reason: typeof REPORT_REASONS[number];
	details: string;
}

type Parsed<T> = { value: T; error?: undefined } | { value?: undefined; error: string };

// One line of text: zero-width spaces (word breaks in Thai and others) and text-direction overrides
// are invisible, so they go; control characters become spaces, then runs of spaces collapse.
// Joiners stay, since emoji and some scripts need them.
const cleanLine = (text: string): string =>
	text.replace(/[\u200b\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();

// Errors name the line as the player typed it, so blank lines still count.
const parseCards = (raw: unknown, cardType: 'A' | 'Q'): Parsed<string[]> => {
	const name = cardType === 'Q' ? 'Prompt' : 'Answer';
	if (!Array.isArray(raw)) return { error: `${name}s must be a list` };

	const cards = new Set<string>();
	for (const [i, line] of raw.entries()) {
		if (typeof line !== 'string') return { error: `${name} ${i + 1} must be text` };
		let text = cleanLine(line);
		if (cardType === 'Q') text = text.replace(/_+/g, '_');
		if (!text) continue;

		const blanks = cardType === 'Q' ? text.split('_').length - 1 : 0;
		if (blanks > MAX_PROMPT_BLANKS) {
			return { error: `${name} ${i + 1} has too many blanks (${blanks} of ${MAX_PROMPT_BLANKS})` };
		}
		const length = displayLength(cardType, text);
		const max = cardType === 'Q' ? MAX_COMMUNITY_PROMPT_LENGTH : MAX_COMMUNITY_ANSWER_LENGTH;
		if (length > max) {
			return { error: `${name} ${i + 1} is too long (${length} of ${max} characters${blanks ? ', counting each blank as 10' : ''})` };
		}
		cards.add(text);
	}
	return { value: [...cards] };
};

/**
 * Check and tidy a deck sent by a player. The text stays as typed, so it must be HTML-escaped
 * before it reaches the game, which renders card text as HTML.
 */
export const parseDeckInput = (body: unknown): Parsed<DeckInput> => {
	const { title: rawTitle, prompts: rawPrompts, answers: rawAnswers } = (body ?? {}) as Record<string, unknown>;

	const title = typeof rawTitle === 'string' ? cleanLine(rawTitle) : '';
	if (!title) return { error: 'Give the deck a title' };
	if (title.length > MAX_DECK_TITLE_LENGTH) {
		return { error: `The title is too long (${title.length} of ${MAX_DECK_TITLE_LENGTH} characters)` };
	}

	const prompts = parseCards(rawPrompts, 'Q');
	if (!prompts.value) return { error: prompts.error };
	const answers = parseCards(rawAnswers, 'A');
	if (!answers.value) return { error: answers.error };

	const total = prompts.value.length + answers.value.length;
	if (total === 0) return { error: 'Add at least one card' };
	if (total > MAX_DECK_CARDS) return { error: `That's too many cards (${total} of ${MAX_DECK_CARDS})` };

	return { value: { title, prompts: prompts.value, answers: answers.value } };
};

export const parseDeckReport = (body: unknown): Parsed<DeckReport> => {
	const { reason: rawReason, details: rawDetails } = (body ?? {}) as Record<string, unknown>;

	const reason = REPORT_REASONS.find(r => r === rawReason);
	if (!reason) return { error: 'Choose a reason for the report' };
	if (rawDetails !== undefined && rawDetails !== null && typeof rawDetails !== 'string') {
		return { error: 'Details must be text' };
	}
	const details = cleanLine(rawDetails ?? '');
	if (details.length > MAX_REPORT_DETAILS_LENGTH) {
		return { error: `Details are too long (${details.length} of ${MAX_REPORT_DETAILS_LENGTH} characters)` };
	}
	return { value: { reason, details } };
};
