import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsEnabled, countBucket, roundsBucket, sendEvent } from './analytics';

describe('analytics', () => {
	const env = { ...process.env };
	const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));

	beforeEach(() => {
		vi.stubGlobal('fetch', fetchMock);
		fetchMock.mockClear();
	});

	afterEach(() => {
		process.env = { ...env };
		vi.unstubAllGlobals();
	});

	it('is off unless production with both host and website ID set', () => {
		process.env.NODE_ENV = 'production';
		process.env.UMAMI_HOST = 'https://stats.example.com';
		delete process.env.UMAMI_WEBSITE_ID;
		expect(analyticsEnabled()).toBe(false);
		process.env.UMAMI_WEBSITE_ID = 'site-id';
		expect(analyticsEnabled()).toBe(true);
		process.env.NODE_ENV = 'development';
		expect(analyticsEnabled()).toBe(false);
	});

	it('sends nothing when off', () => {
		process.env.NODE_ENV = 'test';
		sendEvent('game_ended', { reason: 'finished' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('posts an event to /api/send with a User-Agent and no party code in the URL', () => {
		process.env.NODE_ENV = 'production';
		process.env.UMAMI_HOST = 'https://stats.example.com/';
		process.env.UMAMI_WEBSITE_ID = 'site-id';
		sendEvent('game_ended', { reason: 'finished' });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://stats.example.com/api/send');
		expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/^PhuckingCards\//);
		const body = JSON.parse(init.body as string);
		expect(body).toEqual({
			type: 'event',
			payload: { website: 'site-id', hostname: 'phuckingcards.com', url: '/game/:partyCode', name: 'game_ended', data: { reason: 'finished' } },
		});
	});

	it('swallows a failed request', async () => {
		process.env.NODE_ENV = 'production';
		process.env.UMAMI_HOST = 'https://stats.example.com';
		process.env.UMAMI_WEBSITE_ID = 'site-id';
		fetchMock.mockImplementationOnce(() => Promise.reject(new Error('down')));
		expect(() => sendEvent('game_ended', { reason: 'abandoned' })).not.toThrow();
		await new Promise(resolve => setTimeout(resolve, 0));
	});

	it('buckets counts', () => {
		expect(countBucket(1)).toBe('1');
		expect(countBucket(4)).toBe('2-5');
		expect(countBucket(10)).toBe('6-20');
		expect(countBucket(25)).toBe('21+');
		expect(roundsBucket(0)).toBe('0');
		expect(roundsBucket(2)).toBe('2');
		expect(roundsBucket(3)).toBe('3-5');
		expect(roundsBucket(8)).toBe('6-10');
		expect(roundsBucket(12)).toBe('11+');
	});
});
