import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackEvent } from './analytics';

describe('trackEvent', () => {
	afterEach(() => { delete window.umami; });

	it('sends the event and data to Umami', () => {
		const track = vi.fn();
		window.umami = { track };
		trackEvent('game_started', { players: 4 });
		expect(track).toHaveBeenCalledWith('game_started', { players: 4 });
	});

	it('does nothing when the script is not loaded', () => {
		expect(() => trackEvent('party_created')).not.toThrow();
	});

	it('swallows errors from the tracker', () => {
		window.umami = { track: () => { throw new Error('boom'); } };
		expect(() => trackEvent('party_created')).not.toThrow();
	});
});
