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

// How many cards the server will keep: it drops blank lines and repeats, and treats any run of
// underscores as one blank.
export const countCards = (lines: string): number =>
	new Set(lines.split('\n').map(line => line.replace(/\s+/g, ' ').replace(/_+/g, '_').trim()).filter(Boolean)).size;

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
