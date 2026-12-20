import { describe, expect, it } from 'vitest';
import { MAX_DECK_CARDS, MAX_DECK_TITLE_LENGTH, MAX_REPORT_DETAILS_LENGTH, parseDeckInput, parseDeckReport } from './deckInput';

const deck = (overrides: Record<string, unknown> = {}) => ({ title: 'Office party', prompts: ['Why am I late? _.'], answers: ['Karen'], ...overrides });
const many = (n: number, word = 'card') => Array.from({ length: n }, (_, i) => `${word} ${i}`);

describe('parseDeckInput', () => {
	it('accepts a deck', () => {
		expect(parseDeckInput(deck())).toEqual({ value: deck() });
	});

	it.each([undefined, null, 'text', 7, [], {}])('refuses a body that is %j', body => {
		expect(parseDeckInput(body).error).toBe('Give the deck a title');
	});

	it.each([undefined, null, '', '   ', '\u200b', 5, {}])('refuses the title %j', title => {
		expect(parseDeckInput(deck({ title })).error).toBe('Give the deck a title');
	});

	it('limits the title length', () => {
		expect(parseDeckInput(deck({ title: 'x'.repeat(MAX_DECK_TITLE_LENGTH) })).error).toBeUndefined();
		expect(parseDeckInput(deck({ title: 'x'.repeat(MAX_DECK_TITLE_LENGTH + 1) })).error).toBe('The title is too long (61 of 60 characters)');
	});

	it.each([undefined, null, 'a\nb', { length: 1 }])('refuses cards sent as %j instead of a list', cards => {
		expect(parseDeckInput(deck({ prompts: cards })).error).toBe('Prompts must be a list');
		expect(parseDeckInput(deck({ answers: cards })).error).toBe('Answers must be a list');
	});

	it.each([null, 5, {}, ['nested']])('refuses a card that is %j', card => {
		expect(parseDeckInput(deck({ answers: ['ok', card] })).error).toBe('Answer 2 must be text');
	});

	it('limits answer length', () => {
		expect(parseDeckInput(deck({ answers: ['x'.repeat(112)] })).error).toBeUndefined();
		expect(parseDeckInput(deck({ answers: ['x'.repeat(113)] })).error).toBe('Answer 1 is too long (113 of 112 characters)');
	});

	it('limits prompt length, counting each blank at the width it is drawn', () => {
		expect(parseDeckInput(deck({ prompts: ['x'.repeat(138)] })).error).toBeUndefined();
		expect(parseDeckInput(deck({ prompts: ['x'.repeat(139)] })).error).toBe('Prompt 1 is too long (139 of 138 characters)');
		expect(parseDeckInput(deck({ prompts: ['x'.repeat(128) + '_'] })).error).toBeUndefined();
		expect(parseDeckInput(deck({ prompts: ['x'.repeat(129) + '_'] })).error).toBe('Prompt 1 is too long (139 of 138 characters, counting each blank as 10)');
	});

	it('counts blank lines when naming a line', () => {
		expect(parseDeckInput(deck({ answers: ['ok', '', '  ', 'x'.repeat(120)] })).error).toBe('Answer 4 is too long (120 of 112 characters)');
	});

	it('treats a run of underscores as one blank, and allows three', () => {
		expect(parseDeckInput(deck({ prompts: ['_____ + ___ = _'] })).value?.prompts).toEqual(['_ + _ = _']);
		expect(parseDeckInput(deck({ prompts: ['_ _ _ _'] })).error).toBe('Prompt 1 has too many blanks (4 of 3)');
	});

	it('leaves underscores in answers alone', () => {
		expect(parseDeckInput(deck({ answers: ['snake__case'] })).value?.answers).toEqual(['snake__case']);
	});

	it('drops blank lines and duplicates', () => {
		expect(parseDeckInput(deck({ answers: ['Karen', '', ' Karen ', 'Bob', '\u200b'] })).value?.answers).toEqual(['Karen', 'Bob']);
	});

	it('limits the number of cards after dropping duplicates', () => {
		const answers = many(MAX_DECK_CARDS - 1);
		expect(parseDeckInput(deck({ answers: [...answers, ...answers] })).error).toBeUndefined();
		expect(parseDeckInput(deck({ answers: many(MAX_DECK_CARDS) })).error).toBe("That's too many cards (301 of 300)");
	});

	it('needs a card, but not one of each kind', () => {
		expect(parseDeckInput(deck({ prompts: [], answers: ['', ' '] })).error).toBe('Add at least one card');
		expect(parseDeckInput(deck({ prompts: [] })).error).toBeUndefined();
		expect(parseDeckInput(deck({ answers: [] })).error).toBeUndefined();
	});

	it('flattens control characters, drops invisible marks, and keeps emoji and accents', () => {
		expect(parseDeckInput(deck({ answers: ['one\r\n\ttwo\u0000', 'ab\u202ecd', 'ภาษา\u200bไทย', '👩‍👩‍👧 café'] })).value?.answers).toEqual(['one two', 'abcd', 'ภาษาไทย', '👩‍👩‍👧 café']);
	});

	it('keeps HTML and SQL as typed', () => {
		const answers = ['<img src=x onerror=alert(1)>', "'; DROP TABLE decks; --", 'Salt & vinegar'];
		expect(parseDeckInput(deck({ answers })).value?.answers).toEqual(answers);
	});

	it('returns only the known fields', () => {
		expect(Object.keys(parseDeckInput(deck({ id: 'x', editKeyHash: 'y' })).value!)).toEqual(['title', 'prompts', 'answers']);
	});
});

describe('parseDeckReport', () => {
	it('accepts a reason with or without details', () => {
		expect(parseDeckReport({ reason: 'copyright' })).toEqual({ value: { reason: 'copyright', details: '' } });
		expect(parseDeckReport({ reason: 'other', details: null })).toEqual({ value: { reason: 'other', details: '' } });
		expect(parseDeckReport({ reason: 'illegal', details: ' see\nline 3 ' })).toEqual({ value: { reason: 'illegal', details: 'see line 3' } });
	});

	it.each([undefined, null, {}, { reason: '' }, { reason: 'boring' }, { reason: ['other'] }])('refuses %j', body => {
		expect(parseDeckReport(body).error).toBe('Choose a reason for the report');
	});

	it('limits details', () => {
		expect(parseDeckReport({ reason: 'other', details: 5 }).error).toBe('Details must be text');
		expect(parseDeckReport({ reason: 'other', details: 'x'.repeat(MAX_REPORT_DETAILS_LENGTH) }).error).toBeUndefined();
		expect(parseDeckReport({ reason: 'other', details: 'x'.repeat(MAX_REPORT_DETAILS_LENGTH + 1) }).error).toBe('Details are too long (301 of 300 characters)');
	});
});
