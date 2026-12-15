import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanPath, cleanUrl, installUrlScrubber } from './analytics';

describe('trackEvent', () => {
	// The tracker is only active with a website ID, which is read when the module loads.
	const load = async (websiteId: string) => {
		vi.stubEnv('VITE_UMAMI_WEBSITE_ID', websiteId);
		vi.resetModules();
		return (await import('./analytics')).trackEvent;
	};

	afterEach(() => {
		vi.unstubAllEnvs();
		delete window.umami;
	});

	it('sends the event and data to Umami', async () => {
		const track = vi.fn();
		window.umami = { track };
		const trackEvent = await load('test-id');
		trackEvent('game_started', { players: 4 });
		expect(track).toHaveBeenCalledWith('game_started', { players: 4 });
	});

	it('does nothing when tracking is off', async () => {
		const track = vi.fn();
		window.umami = { track };
		const trackEvent = await load('');
		trackEvent('party_created');
		expect(track).not.toHaveBeenCalled();
	});

	it('does nothing when the script is not loaded', async () => {
		const trackEvent = await load('test-id');
		expect(() => trackEvent('party_created')).not.toThrow();
	});

	it('swallows errors from the tracker', async () => {
		window.umami = { track: () => { throw new Error('boom'); } };
		const trackEvent = await load('test-id');
		expect(() => trackEvent('party_created')).not.toThrow();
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
		['/abc-123', '/game/:partyCode'],
		['/abc-123/', '/game/:partyCode'],
	])('cleans %s to %s', (path, expected) => {
		expect(cleanPath(path)).toBe(expected);
	});

	it('cleans absolute and relative same-site URLs and drops query and hash', () => {
		expect(cleanUrl(`${origin}/join/secret?x=1#y`, origin)).toBe(`${origin}/join/:code`);
		expect(cleanUrl('/secret?x=1', origin)).toBe('/game/:partyCode');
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
