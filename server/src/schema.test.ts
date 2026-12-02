import { describe, expect, it } from 'vitest';
import game, { markGameStarted, partyCodesFor } from '@/schema';

const noop = () => {};

describe('partyCodesFor', () => {
	it("lists only the parties a session has joined, so a reconnect rejoins just those rooms", async () => {
		await game.joinGame('pcfA', 'sess-alice', 'Alice');
		await game.joinGame('pcfB', 'sess-alice', 'Alice');
		await game.joinGame('pcfB', 'sess-bob', 'Bob');
		await game.joinGame('pcfC', 'sess-cath', 'Cath');

		expect(partyCodesFor('sess-alice').sort()).toEqual(['pcfA', 'pcfB']);
		expect(partyCodesFor('sess-bob')).toEqual(['pcfB']);
		expect(partyCodesFor('sess-nobody')).toEqual([]);
		expect(partyCodesFor('')).toEqual([]);
	});
});

describe('lobby started flag', () => {
	it('tells the lobby once the host has started the game', async () => {
		await game.joinGame('startA', 'sess-1', 'Alice');
		expect((await game.getLobbyState('startA', 'sess-1', noop)).started).toBe(false);
		markGameStarted('startA');
		expect((await game.getLobbyState('startA', 'sess-1', noop)).started).toBe(true);
	});

	it('reports not started for a party with no game, and ignores starts for unknown parties', async () => {
		markGameStarted('no-such-party');
		expect(await game.getLobbyState('no-such-party', 'sess-1', noop)).toEqual({ players: [], currentPlayer: null, started: false });
		expect(partyCodesFor('sess-1')).not.toContain('no-such-party');
	});
});
