import { DEFAULT_GAME_CONFIG } from '@/types';

// Limits the server enforces (server/src/utils/deckInput.ts and models/Game.ts).
export const MAX_DECK_TITLE_LENGTH = 60;
export const MAX_DECK_CARDS = 300;
export const MIN_DECK_PROMPTS = 5;
export const MAX_REPORT_DETAILS_LENGTH = 300;

// A deck played on its own holds back three answers per player on top of their hand.
const ANSWERS_PER_SEAT = DEFAULT_GAME_CONFIG.handSize + 3;
export const MIN_DECK_ANSWERS = 3 * ANSWERS_PER_SEAT;
export const deckSeats = (answers: number): number => Math.floor(answers / ANSWERS_PER_SEAT);
export const playsAlone = (prompts: number, answers: number): boolean =>
	prompts >= MIN_DECK_PROMPTS && answers >= MIN_DECK_ANSWERS;

// One line of text, tidied the way the server does it (server/src/utils/cleanLine.ts).
export const cleanLine = (text: string): string =>
	text.replace(/[\u200b\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();

// How many cards the server will keep. Mirrors its clean-up (server/src/utils/deckInput.ts): blank
// lines and repeats go, and in prompts any run of underscores is one blank.
export const countCards = (lines: string, cardType: 'A' | 'Q'): number =>
	new Set(lines.split('\n').map(line => {
		const text = cleanLine(line);
		return cardType === 'Q' ? text.replace(/_+/g, '_') : text;
	}).filter(Boolean)).size;

export const countOf = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

// The API returns deck text as typed, but Card renders its text as HTML. Escape it first.
export const cardHtml = (text: string): string => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

export const numAnswers = (prompt: string): number => Math.max(1, prompt.split('_').length - 1);

// The edit key of each deck made or edited here. Storage can be blocked or full, and then the
// edit link is the only copy.
const storageKey = (deckID: string) => `deck-key:${deckID}`;

export const readDeckKey = (deckID: string): string | null => {
	try {
		return localStorage.getItem(storageKey(deckID));
	} catch {
		return null;
	}
};

export const rememberDeckKey = (deckID: string, editKey: string): void => {
	try {
		localStorage.setItem(storageKey(deckID), editKey);
	} catch { /* the edit link still works */ }
};

export const forgetDeckKey = (deckID: string): void => {
	try {
		localStorage.removeItem(storageKey(deckID));
	} catch { /* nothing was stored */ }
};

// Unsaved work in the editor, kept for this tab so following a link or going back can't lose it.
export interface DeckDraft { title: string; prompts: string; answers: string }
const draftKey = (deckID?: string) => `deck-draft:${deckID ?? 'new'}`;

export const readDraft = (deckID?: string): DeckDraft | null => {
	try {
		return JSON.parse(sessionStorage.getItem(draftKey(deckID)) ?? 'null');
	} catch {
		return null;
	}
};

export const saveDraft = (deckID: string | undefined, draft: DeckDraft | null): void => {
	try {
		if (draft) sessionStorage.setItem(draftKey(deckID), JSON.stringify(draft));
		else sessionStorage.removeItem(draftKey(deckID));
	} catch { /* storage is blocked or full: the text is still on the page */ }
};
