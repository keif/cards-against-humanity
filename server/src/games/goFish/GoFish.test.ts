import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import { STALE_MOVE, TURN_SECONDS } from '@/models/TurnGame';
import GoFish from './GoFish';
import { FishRound } from './rules';

const config: GameConfig = { ...DEFAULT_GAME_CONFIG, game: 'goFish' };

const table: FishRound = {
	seats: [0, 1, 2],
	hands: { 0: ['H7', 'C9'], 1: ['D7', 'S7', 'D3'], 2: ['S4', 'S5'] },
	books: { 0: [], 1: ['A'], 2: [] },
	pond: ['C2', 'D2', 'H2', 'CK', 'CQ', 'CJ'], // CJ is drawn next
	turn: 0,
	turnsPlayed: 3,
	log: [],
	lastTurn: {},
	drawn: {},
};

describe('GoFish', () => {
	let notify: ReturnType<typeof vi.fn>;
	beforeEach(() => { vi.useFakeTimers(); notify = vi.fn(); });
	afterEach(() => vi.useRealTimers());

	const seat = (count: number) => {
		const party = new GoFish('FISHES', notify, config);
		['Alice', 'Bob', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus'].slice(0, count).forEach((name, i) => party.addNewPlayer(name, `s${i}`));
		return party;
	};
	const playing = (changes: Partial<FishRound> = {}) => {
		const party = seat(3);
		party.start();
		party.round = { ...table, ...changes };
		return party;
	};
	const view = (party: GoFish, sessionID = 's0') => party.getState(sessionID)!;
	const ask = (party: GoFish, sessionID: string, target: unknown, rank: unknown) => party.ask(sessionID, party.moveNum, { target, rank });
	const here = (...sessions: string[]) => () => new Set(sessions);
	// Alice makes the last book and wins.
	const lastBook = { hands: { 0: ['H7', 'C7'], 1: ['D7', 'S7'], 2: [] }, pond: [], books: { 0: ['2', '3'], 1: ['A'], 2: [] } };

	describe('starting', () => {
		it('deals once the host starts, with at least two players', () => {
			expect(seat(1).start()).toBe(false);
			const party = seat(3);
			expect(party.getState('s0')).toBeNull();
			expect(party.start()).toBe(true);
			expect(view(party)).toMatchObject({ gameNum: 1, me: 0, timeLeft: TURN_SECONDS, log: [], winners: null, hostName: 'Alice', isHost: true });
			expect(view(party).pondCount).toBeLessThanOrEqual(37);
		});

		it('seats six at most', () => {
			const party = seat(7);
			expect(Object.keys(party.players)).toHaveLength(6);
			expect(party.addNewPlayer('Gus', 's6')).toBe(false);
		});
	});

	describe('asking', () => {
		it('hands the cards over and lets the asker go again', () => {
			const party = playing();
			expect(ask(party, 's0', 1, '7')).toBeNull();
			expect(view(party)).toMatchObject({ turn: 0, hand: ['H7', 'C9', 'D7', 'S7'], log: [{ asker: 0, target: 1, rank: '7', got: 2 }] });
			expect(view(party, 's1').hand).toEqual(['D3']);
		});

		it('gives the next player a full turn after a miss', () => {
			const party = playing();
			vi.advanceTimersByTime(40_000);
			ask(party, 's0', 2, '7');
			expect(view(party, 's1')).toMatchObject({ turn: 1, timeLeft: TURN_SECONDS });
		});

		it('gives a fresh countdown for each ask in a turn', () => {
			const party = playing();
			vi.advanceTimersByTime(40_000);
			ask(party, 's0', 1, '7');
			expect(view(party).timeLeft).toBe(TURN_SECONDS);
		});

		it('refuses one out of turn, from outside the party, or that breaks the rules, changing nothing', () => {
			const party = playing();
			const before = JSON.stringify(party.toSnapshot());
			expect(ask(party, 's1', 0, '7')).toBe('It isn\'t your turn');
			expect(ask(party, 'stranger', 0, '7')).toBe('It isn\'t your turn');
			expect(ask(party, 's0', 1, 'K')).toBe('Ask for a rank you hold');
			expect(party.ask('s0', party.moveNum, null)).toBe('Choose another player to ask');
			expect(JSON.stringify(party.toSnapshot())).toBe(before);
		});

		it.each([undefined, null, '0', NaN, {}])('refuses an ask made against %j', moveNum => {
			expect(playing().ask('s0', moveNum, { target: 1, rank: '7' })).toBe(STALE_MOVE);
		});

		it('counts a double tap once', () => {
			const party = playing();
			const { moveNum } = party;
			expect(party.ask('s0', moveNum, { target: 1, rank: '7' })).toBeNull();
			expect(party.ask('s0', moveNum, { target: 1, rank: '7' })).toBe(STALE_MOVE);
			expect(view(party).log).toHaveLength(1);
		});
	});

	describe('what each player is sent', () => {
		it('shows a drawn card to nobody but the player who drew it', () => {
			const party = playing();
			ask(party, 's0', 2, '7');
			expect(view(party).drew).toBe('CJ');
			for (const other of ['s1', 's2']) expect(JSON.stringify(view(party, other))).not.toContain('CJ');
			expect(view(party, 's1').drew).toBeUndefined();
		});

		it('stops naming a drawn card once it has left the player\'s hand', () => {
			const party = playing({ hands: { 0: ['H7', 'C9'], 1: ['HJ', 'D3'], 2: ['S4'] } });
			ask(party, 's0', 2, '7');
			expect(view(party).drew).toBe('CJ');
			ask(party, 's1', 0, 'J');
			expect(view(party)).toMatchObject({ hand: ['H7', 'C9'], drew: undefined });
		});

		it('never holds another hand, the pond or a session', () => {
			const party = playing();
			party.round!.pond = ['C2', 'D2'];
			party.addNewPlayer('Late', 's3'); // too few cards left, so waiting
			for (const [sessionID, own] of [['s0', 0], ['s1', 1], ['s2', 2], ['s3', 3]] as const) {
				const state = view(party, sessionID);
				const sent = JSON.stringify(state);
				const hidden = [...party.round!.pond, ...Object.entries(party.round!.hands).filter(([pID]) => Number(pID) !== own).flatMap(([, hand]) => hand)];
				for (const card of hidden) expect(sent).not.toContain(card);
				expect(sent).not.toMatch(/"s\d"/);
				expect(state.hand).toEqual(party.round!.hands[own] ?? []);
			}
			expect(view(party).players.map(({ name, cardCount, books, inRound }) => [name, cardCount, books, inRound]))
				.toEqual([['Alice', 2, [], true], ['Bob', 3, ['A'], true], ['Cy', 2, [], true], ['Late', 0, [], false]]);
			expect(party.getState('stranger')).toBeNull();
		});

		it('shows asks from your last turn on, and none from before it', () => {
			const event = (asker: number, turn: number) => ({ asker, target: (asker + 1) % 3, rank: '7', got: 0, lucky: false, turn });
			// Turns 3, 4 and 5 were Alice's, Bob's and Cy's. It's turn 6, Alice's again.
			const party = playing({ turnsPlayed: 6, log: [event(0, 3), event(1, 4), event(2, 5)], lastTurn: { 0: 3, 1: 4, 2: 5 } });
			const turns = (sessionID: string) => view(party, sessionID).log.map(({ turn }) => turn);
			expect(turns('s0')).toEqual([3, 4, 5]);
			expect(turns('s1')).toEqual([4, 5]);
			expect(turns('s2')).toEqual([5]);
			// Someone coming or going changes nobody else's view.
			party.addNewPlayer('Dee', 's3');
			expect(['s0', 's1', 's2', 's3'].map(turns)).toEqual([[3, 4, 5], [4, 5], [5], []]);
			party.removePlayer('s0', 3);
			expect(['s0', 's1', 's2'].map(turns)).toEqual([[3, 4, 5], [4, 5], [5]]);
		});
	});

	describe('the end', () => {
		it('stops the clock and names the winner', () => {
			const party = playing(lastBook);
			ask(party, 's0', 1, '7');
			expect(view(party, 's1')).toMatchObject({ winners: [0], timeLeft: 0 });
			expect(party.roundTimer).toBeNull();
			expect(ask(party, 's0', 1, '7')).toBe(STALE_MOVE);
			expect(party.removePlayer('s0', 1)).toBe('The game is over. Start a new one before removing anyone.');
		});

		it('lets the host start again, with the first turn moving round', async () => {
			const party = playing();
			const cb = vi.fn();
			await party.restartGame('s0', cb);
			expect(cb).toHaveBeenLastCalledWith(false, 'The game is still going');
			party.round = { ...table, ...lastBook };
			ask(party, 's0', 1, '7');
			await party.restartGame('s1', cb);
			expect(cb).toHaveBeenLastCalledWith(false, 'Only the host can start a new game');
			await party.restartGame('s0', cb);
			expect(cb).toHaveBeenLastCalledWith(true, 'New game started');
			expect(view(party)).toMatchObject({ gameNum: 2, winners: null, log: [] });
			expect(view(party).turn).toBe(1);
		});
	});

	describe('the turn clock', () => {
		it('ends the turn with nothing drawn', () => {
			const party = playing();
			ask(party, 's0', 2, '7');
			vi.advanceTimersByTime(TURN_SECONDS * 1000);
			expect(view(party, 's1')).toMatchObject({ turn: 2, hand: ['D7', 'S7', 'D3'], pondCount: 5, timeLeft: TURN_SECONDS, notice: 'Bob ran out of time.' });
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it('ends the game at last if nobody ever plays', () => {
			const party = playing();
			ask(party, 's0', 2, '7');
			vi.advanceTimersByTime(TURN_SECONDS * 1000 * 310);
			expect(view(party)).toMatchObject({ winners: [1], timeLeft: 0 });
		});
	});

	describe('players who have gone', () => {
		it('are skipped, but can still be asked', () => {
			const party = playing();
			party.setPresenceProvider(here('s0', 's2'));
			ask(party, 's0', 2, '7');
			expect(view(party, 's2')).toMatchObject({ turn: 2, notice: 'Bob is away, so their turn was skipped.' });
			party.round = { ...party.round!, turn: 0 };
			expect(ask(party, 's0', 1, '7')).toBeNull();
			expect(view(party).hand).toContain('D7');
		});

		it('end the game when only they have cards and the pond is empty', () => {
			const party = playing({ hands: { 0: [], 1: ['D7', 'S7', 'D3'], 2: ['H7', 'C7'] }, pond: [], turn: 1, books: { 0: ['2'], 1: [], 2: [] } });
			party.checkPresence(here('s0')());
			expect(view(party)).toMatchObject({ winners: [0], timeLeft: 0 });
			expect(view(party).notice).toBe('Bob is away, so their turn was skipped. Cy is away, so their turn was skipped.');
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it('do not end it while someone here can still draw', () => {
			const party = playing({ hands: { 0: [], 1: ['D7', 'S7'], 2: ['H7', 'C7'] }, pond: ['D2', 'C2'], turn: 1 });
			party.checkPresence(here('s0')());
			expect(view(party)).toMatchObject({ turn: 0, hand: ['C2'], winners: null, timeLeft: TURN_SECONDS });
		});

		it('leave the game waiting when nobody is left', () => {
			const party = playing();
			party.setPresenceProvider(here());
			party.checkPresence();
			vi.advanceTimersByTime(TURN_SECONDS * 1000 * 5);
			expect(party.round).toEqual(table);
			party.setPresenceProvider(here('s0'));
			expect(view(party)).toMatchObject({ turn: 0, timeLeft: TURN_SECONDS });
		});
	});

	describe('joining late', () => {
		it('deals them in from the pond without spoiling an ask on its way', () => {
			const party = playing();
			const { moveNum } = party;
			expect(party.addNewPlayer('Dee', 's3')).toBe(true);
			expect(view(party, 's3')).toMatchObject({ me: 3, hand: ['D2', 'H2', 'CK', 'CQ', 'CJ'], pondCount: 1 });
			expect(party.ask('s0', moveNum, { target: 3, rank: '7' })).toBeNull();
			expect(party.addNewPlayer('Dee', 's3')).toBe(true); // a repeat join changes nothing
			expect(view(party, 's3').hand).toHaveLength(5);
		});

		it('has them wait for the next game when the pond is low', async () => {
			const party = playing({ ...lastBook, pond: ['C2', 'D2'] });
			party.addNewPlayer('Dee', 's3');
			expect(view(party, 's3')).toMatchObject({ hand: [], players: [{}, {}, {}, { name: 'Dee', inRound: false }] });
			expect(ask(party, 's0', 3, '7')).toBe('Choose another player to ask');
			party.round = { ...table, ...lastBook };
			ask(party, 's0', 1, '7');
			await party.restartGame('s0', vi.fn());
			expect(view(party, 's3').players[3].inRound).toBe(true);
		});

		it('does not deal anyone in after the end', () => {
			const party = playing({ result: { winners: [1] } });
			party.addNewPlayer('Dee', 's3');
			expect(view(party, 's3')).toMatchObject({ hand: [], winners: [1] });
		});
	});

	describe('removing a player', () => {
		it('returns their cards to the pond and moves the turn on', () => {
			const party = playing({ turn: 1 });
			vi.advanceTimersByTime(40_000);
			expect(party.removePlayer('s0', 1)).toBeNull();
			expect(view(party)).toMatchObject({ turn: 2, pondCount: 9, timeLeft: TURN_SECONDS, notice: 'Bob was removed by the host.' });
			expect(view(party).players.map(({ name }) => name)).toEqual(['Alice', 'Cy']);
			expect(party.addNewPlayer('Bob', 's1')).toBe(false);
		});

		it('stops the clock if that ends the game', () => {
			const party = playing({ hands: { 0: [], 1: [], 2: [] }, pond: [], books: { 0: ['2'], 1: [], 2: ['3'] } });
			expect(party.roundTimer).not.toBeNull();
			party.removePlayer('s0', 2);
			expect(view(party)).toMatchObject({ winners: [0], timeLeft: 0 });
			expect(party.roundTimer).toBeNull();
		});

		it('sends the last player back to the lobby, without claiming anything was saved', () => {
			const party = seat(2);
			party.start();
			party.removePlayer('s0', 1);
			expect(party.getState('s0')).toBeNull();
			expect(party.started).toBe(false);
			expect(party.lobbyNotice).toBe('Bob was removed by the host. You need at least 2 players to carry on.');
		});

		it('deals afresh when only someone waiting is left to play with', () => {
			const party = seat(2);
			party.start();
			party.round = { ...table, seats: [0, 1], pond: ['C2'] };
			party.addNewPlayer('Dee', 's3');
			party.removePlayer('s0', 1);
			expect(view(party, 's3').players.map(({ name, inRound }) => [name, inRound])).toEqual([['Alice', true], ['Dee', true]]);
		});
	});

	describe('across a restart', () => {
		const restart = (party: GoFish) => GoFish.fromSnapshot(JSON.parse(JSON.stringify(party.toSnapshot())), notify);

		it('carries on mid-turn with a fresh countdown', () => {
			const party = playing();
			ask(party, 's0', 2, '7');
			vi.advanceTimersByTime(40_000);
			const restored = restart(party);
			for (const sessionID of ['s0', 's1', 's2']) expect(view(restored, sessionID)).toEqual({ ...view(party, sessionID), timeLeft: TURN_SECONDS });
			expect(ask(restored, 's1', 0, '7')).toBeNull();
		});

		it('keeps a finished game and an unstarted lobby as they were', () => {
			const party = playing(lastBook);
			ask(party, 's0', 1, '7');
			expect(view(restart(party))).toEqual(view(party));
			expect(restart(seat(2)).getState('s0')).toBeNull();
		});

		it('saves every field that is part of the game', () => {
			const party = playing();
			const process = ['roundFinishedNotifier', 'roundTimer', 'presentSessions', 'turnEndsAt', 'getPlayer', 'setRoundFinishedNotifier'];
			const state = Object.keys(party).filter(field => !process.includes(field));
			expect(Object.keys(party.toSnapshot())).toEqual(expect.arrayContaining(state));
		});
	});
});
