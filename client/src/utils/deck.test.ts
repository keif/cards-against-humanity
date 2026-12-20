import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardHtml, countCards, deckSeats, forgetDeckKey, numAnswers, playsAlone, readDeckKey, rememberDeckKey } from './deck';

describe('countCards', () => {
	it('counts what the server will keep: no blank lines, repeats or extra underscores', () => {
		expect(countCards('', 'Q')).toBe(0);
		expect(countCards('One\n\n  One \nTwo\r\nWhy _?\nWhy ____?\nT\u200bwo', 'Q')).toBe(3);
	});

	it('leaves underscores in answers alone, as the server does', () => {
		expect(countCards('a_b\na__b', 'A')).toBe(2);
	});
});

describe('playing a deck on its own', () => {
	it('needs five prompts and 39 answers, and seats one player per 13 answers', () => {
		expect(playsAlone(5, 39)).toBe(true);
		expect(playsAlone(4, 39)).toBe(false);
		expect(playsAlone(5, 38)).toBe(false);
		expect([38, 39, 51, 52].map(deckSeats)).toEqual([2, 3, 3, 4]);
	});
});

describe('cardHtml', () => {
	it('escapes everything that could become markup', () => {
		const text = `<img src=x onerror="a('b')"> & co`;
		const el = document.createElement('p');
		el.innerHTML = cardHtml(text);
		expect(el.children).toHaveLength(0);
		expect(el.textContent).toBe(text);
	});
});

it('takes one answer per blank, and one when there are none', () => {
	expect(['Why?', 'Why _?', '_ and _', '_ _ _'].map(numAnswers)).toEqual([1, 1, 2, 3]);
});

describe('edit keys', () => {
	afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

	it('are remembered per deck until forgotten', () => {
		rememberDeckKey('a', 'key-a');
		expect(readDeckKey('a')).toBe('key-a');
		expect(readDeckKey('b')).toBeNull();
		forgetDeckKey('a');
		expect(readDeckKey('a')).toBeNull();
	});

	it('do not throw when the browser blocks storage', () => {
		const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
		vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);
		expect(readDeckKey('a')).toBeNull();
		expect(() => rememberDeckKey('a', 'k')).not.toThrow();
		expect(() => forgetDeckKey('a')).not.toThrow();
	});
});
