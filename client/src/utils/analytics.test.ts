import { describe, expect, it } from 'vitest';
import { cleanPath, cleanUrl, countBucket } from './analytics';

describe('cleanPath', () => {
	it('keeps pages without a party code', () => {
		expect(cleanPath('/')).toBe('/');
		expect(cleanPath('/join')).toBe('/join');
		expect(cleanPath('/products/')).toBe('/products');
		expect(cleanPath('/community/cards')).toBe('/community/cards');
	});

	it('replaces the party code in the lobby path', () => {
		expect(cleanPath('/join/k7qxmz')).toBe('/join/:code');
	});

	it('replaces the party code in the game path', () => {
		expect(cleanPath('/k7qxmz')).toBe('/game/:partyCode');
		expect(cleanPath('/game/k7qxmz')).toBe('/game/:partyCode');
	});
});

describe('cleanUrl', () => {
	const origin = 'https://phuckingcards.com';

	it('cleans same-site absolute URLs and drops the query and hash', () => {
		expect(cleanUrl('https://phuckingcards.com/join/k7qxmz?x=1#y', origin)).toBe('https://phuckingcards.com/join/:code');
	});

	it('cleans bare paths', () => {
		expect(cleanUrl('/k7qxmz', origin)).toBe('/game/:partyCode');
	});

	it('leaves other sites alone', () => {
		expect(cleanUrl('https://example.com/k7qxmz', origin)).toBe('https://example.com/k7qxmz');
		expect(cleanUrl('', origin)).toBe('');
		expect(cleanUrl(undefined, origin)).toBeUndefined();
	});
});

describe('countBucket', () => {
	it('buckets counts', () => {
		expect(countBucket(1)).toBe('1');
		expect(countBucket(3)).toBe('2-5');
		expect(countBucket(12)).toBe('6-20');
		expect(countBucket(40)).toBe('21+');
	});
});
