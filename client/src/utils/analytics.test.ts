import { beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.fn();
vi.mock('@/analytics', () => ({ analytics: { track: (...args: unknown[]) => track(...args) } }));

import { trackEvent } from './analytics';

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
