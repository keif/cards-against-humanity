import { describe, expect, it } from 'vitest';
import game, { startGameAsHost } from '@/schema';

const noop = () => {};

describe('starting from the lobby', () => {
	const everyone = new Set(['sess-1', 'sess-2', 'sess-3']);

	it('lets the host start, and tells the lobby it has started', async () => {
		await game.joinGame('startA', 'sess-1', 'Alice');
		await game.joinGame('startA', 'sess-2', 'Bob');
		expect((await game.getLobbyState('startA', 'sess-2', noop)).started).toBe(false);
		expect(startGameAsHost('startA', 'sess-1', everyone)).toBe(true);
		expect((await game.getLobbyState('startA', 'sess-2', noop)).started).toBe(true);
	});

	it('refuses anyone but the host, including people outside the party', async () => {
		await game.joinGame('startB', 'sess-1', 'Alice');
		await game.joinGame('startB', 'sess-2', 'Bob');
		expect(startGameAsHost('startB', 'sess-2', everyone)).toBe(false);
		expect(startGameAsHost('startB', 'sess-outsider', everyone)).toBe(false);
		expect(startGameAsHost('startB', '', everyone)).toBe(false);
		expect((await game.getLobbyState('startB', 'sess-1', noop)).started).toBe(false);
	});

	it('tells each lobby player who the host is', async () => {
		await game.joinGame('hostA', 'sess-1', 'Alice');
		await game.joinGame('hostA', 'sess-2', 'Bob');
		expect(await game.getLobbyState('hostA', 'sess-1', noop, undefined, everyone)).toMatchObject({ hostName: 'Alice', isHost: true });
		expect(await game.getLobbyState('hostA', 'sess-2', noop, undefined, everyone)).toMatchObject({ hostName: 'Alice', isHost: false });
		// Alice has left: Bob can start, matching startGameAsHost.
		expect(await game.getLobbyState('hostA', 'sess-2', noop, undefined, new Set(['sess-2']))).toMatchObject({ hostName: 'Bob', isHost: true });
		expect(await game.getLobbyState('hostA', 'sess-outsider', noop, undefined, everyone)).toMatchObject({ hostName: 'Alice', isHost: false });
	});

	it('passes hosting to the next player when the first has left', async () => {
		await game.joinGame('startC', 'sess-1', 'Alice');
		await game.joinGame('startC', 'sess-2', 'Bob');
		const aliceGone = new Set(['sess-2']);
		expect(startGameAsHost('startC', 'sess-1', aliceGone)).toBe(false);
		expect(startGameAsHost('startC', 'sess-2', aliceGone)).toBe(true);
	});

	it('refuses a party with no game, and reports it as not started', async () => {
		expect(startGameAsHost('no-such-party', 'sess-1', everyone)).toBe(false);
		expect(await game.getLobbyState('no-such-party', 'sess-1', noop)).toEqual({ players: [], currentPlayer: null, started: false, hostName: null, isHost: false });
	});
});
