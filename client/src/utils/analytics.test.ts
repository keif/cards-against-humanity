import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const track = vi.fn();
vi.mock('@/analytics', () => ({ analytics: { track: (...args: unknown[]) => track(...args) } }));

import { cleanPath, cleanUrl, installUrlScrubber, tagUmamiScript, trackEvent } from './analytics';

describe('trackEvent', () => {
	beforeEach(() => track.mockReset());

	it('forwards the event and data to the shared analytics client', () => {
		trackEvent('game_started', { players: 4 });
		expect(track).toHaveBeenCalledWith('game_started', { players: 4 });
	});

	it('works without a payload', () => {
		trackEvent('party_created');
		expect(track).toHaveBeenCalledWith('party_created', undefined);
	});
});

describe('party code scrubbing', () => {
	const origin = 'https://phuckingcards.com';

	it.each([
		['/', '/'],
		['/privacy', '/privacy'],
		['/privacy/', '/privacy'],
		['/join', '/join'],
		['/join/abc-123', '/join/:code'],
		['/tv/abc-123', '/tv/:code'],
		['/eights/abc-123', '/eights/:code'],
		['/fish/abc-123', '/fish/:code'],
		['/decks/new', '/decks/new'],
		['/play', '/play'],
		['/whats-new', '/whats-new'],
		['/decks/0123456789abcdef', '/decks/:id'],
		['/decks/0123456789abcdef/edit', '/decks/:id/edit'],
		['/decks/0123456789abcdef/edit/', '/decks/:id/edit'],
		['/abc-123', '/game/:partyCode'],
		['/abc-123/', '/game/:partyCode'],
	])('cleans %s to %s', (path, expected) => {
		expect(cleanPath(path)).toBe(expected);
	});

	it('cleans absolute and relative same-site URLs and drops query and hash', () => {
		expect(cleanUrl(`${origin}/join/secret?x=1#y`, origin)).toBe(`${origin}/join/:code`);
		expect(cleanUrl('/secret?x=1', origin)).toBe('/game/:partyCode');
		expect(cleanUrl(`${origin}/decks/0123456789abcdef/edit#secret-key`, origin)).toBe(`${origin}/decks/:id/edit`);
	});

	it('leaves other sites and empty values alone', () => {
		expect(cleanUrl('https://example.com/abc', origin)).toBe('https://example.com/abc');
		expect(cleanUrl(undefined, origin)).toBeUndefined();
		expect(cleanUrl('', origin)).toBe('');
	});

	it('scrubs url and referrer in the payload Umami sends, keeping the rest', () => {
		installUrlScrubber();
		const out = window.umamiBeforeSend!('event', {
			url: `${window.location.origin}/join/secret`,
			referrer: `${window.location.origin}/secret`,
			name: 'party_joined',
		});
		expect(out).toEqual({
			url: `${window.location.origin}/join/:code`,
			referrer: `${window.location.origin}/game/:partyCode`,
			name: 'party_joined',
		});
		delete window.umamiBeforeSend;
	});
});

describe('tagUmamiScript', () => {
	afterEach(() => { document.head.innerHTML = ''; });

	it('adds the privacy attributes to the injected Umami script', () => {
		const el = document.createElement('script');
		el.setAttribute('data-website-id', 'abc');
		document.head.appendChild(el);
		tagUmamiScript();
		expect(el.getAttribute('data-before-send')).toBe('umamiBeforeSend');
		expect(el.getAttribute('data-exclude-search')).toBe('true');
		expect(el.getAttribute('data-exclude-hash')).toBe('true');
	});

	it('does nothing when no script was injected', () => {
		expect(() => tagUmamiScript()).not.toThrow();
	});
});
