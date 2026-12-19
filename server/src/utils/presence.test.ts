import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPresence, DISCONNECT_GRACE_MS } from './presence';

describe('presence', () => {
	let onGraceExpired: ReturnType<typeof vi.fn>;
	let presence: ReturnType<typeof createPresence>;

	beforeEach(() => {
		vi.useFakeTimers();
		onGraceExpired = vi.fn();
		presence = createPresence({ onGraceExpired });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('defaults to a 15-second grace period', () => {
		expect(DISCONNECT_GRACE_MS).toBe(15_000);
	});

	it('keeps a dropped player present until the grace period ends, then reports it once', () => {
		presence.connect('sock-1', 'cath');
		presence.disconnect('sock-1');
		expect(presence.connected().has('cath')).toBe(false);
		expect(presence.present().has('cath')).toBe(true);
		expect([...presence.dropped()]).toEqual(['cath']);

		vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1);
		expect(onGraceExpired).not.toHaveBeenCalled();
		expect(presence.present().has('cath')).toBe(true);

		vi.advanceTimersByTime(1);
		expect(onGraceExpired).toHaveBeenCalledTimes(1);
		expect(onGraceExpired).toHaveBeenCalledWith('cath');
		expect(presence.present().has('cath')).toBe(false);
		expect(presence.dropped().size).toBe(0);

		vi.advanceTimersByTime(DISCONNECT_GRACE_MS * 3);
		expect(onGraceExpired).toHaveBeenCalledTimes(1);
	});

	it('forgets the drop when the player reconnects in time', () => {
		presence.connect('sock-1', 'cath');
		presence.disconnect('sock-1');
		vi.advanceTimersByTime(2_000);
		presence.connect('sock-2', 'cath');
		vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
		expect(onGraceExpired).not.toHaveBeenCalled();
		expect(presence.connected().has('cath')).toBe(true);
	});

	it('needs no grace while another tab keeps the session connected', () => {
		presence.connect('phone', 'cath');
		presence.connect('laptop', 'cath');
		presence.disconnect('phone');
		vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
		expect(onGraceExpired).not.toHaveBeenCalled();
		expect(presence.connected().has('cath')).toBe(true);
	});

	it('times a repeated drop from the latest one, ignoring the earlier timer', () => {
		presence.connect('sock-1', 'cath');
		presence.disconnect('sock-1');
		vi.advanceTimersByTime(10_000);
		presence.connect('sock-2', 'cath');
		presence.disconnect('sock-2');

		vi.advanceTimersByTime(5_000); // the first drop's timer fires here
		expect(onGraceExpired).not.toHaveBeenCalled();
		expect(presence.present().has('cath')).toBe(true);

		vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 5_000);
		expect(onGraceExpired).toHaveBeenCalledTimes(1);
	});

	it('ignores unknown sockets and maps sockets to sessions', () => {
		presence.disconnect('never-seen');
		presence.connect('sock-1', 'alice');
		expect(presence.sessionFor('sock-1')).toBe('alice');
		expect(presence.sessionFor('nope')).toBeUndefined();
		vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
		expect(onGraceExpired).not.toHaveBeenCalled();
		expect([...presence.present()]).toEqual(['alice']);
	});

	it('honours a custom grace period', () => {
		const quick = createPresence({ graceMs: 100, onGraceExpired });
		quick.connect('s', 'bob');
		quick.disconnect('s');
		vi.advanceTimersByTime(100);
		expect(onGraceExpired).toHaveBeenCalledWith('bob');
	});
});

describe('presence after a restart', () => {
	afterEach(() => vi.useRealTimers());

	it('gives players of restored games the grace period to reconnect', () => {
		vi.useFakeTimers();
		const onGraceExpired = vi.fn();
		const presence = createPresence({ onGraceExpired });
		presence.connect('sock-1', 'early');

		presence.awaitReturn(['early', 'back-soon', 'gone']);
		expect([...presence.present()].sort()).toEqual(['back-soon', 'early', 'gone']);
		expect(presence.dropped().has('early')).toBe(false);

		presence.connect('sock-2', 'back-soon');
		vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
		expect(onGraceExpired.mock.calls).toEqual([['gone']]);
		expect(presence.present().has('gone')).toBe(false);
	});
});
