import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import CrazyEights, { STALE_MOVE, TURN_SECONDS } from './CrazyEights';
import { CardRules, DEFAULT_RULES, EightsRound } from './rules';
import savedMidTurn from './testdata/save-v1.json';

const WINNING_SCORE = 100;
const config: GameConfig = { ...DEFAULT_GAME_CONFIG, game: 'crazyEights' };

// A round where Alice (0) can play H5 or the 8, and nobody is about to go out.
const table: EightsRound = {
	seats: [0, 1, 2],
	hands: { 0: ['H5', 'C8', 'C9'], 1: ['D5', 'D3'], 2: ['S5', 'S6'] },
	drawPile: ['CK', 'CQ', 'CJ', 'CT', 'C7', 'C6'],
	discards: ['H2'],
	top: 'H3',
	suit: 'H',
	turn: 0,
	draws: 0,
	passes: 0,
	turnsPlayed: 0,
};

describe('CrazyEights', () => {
	let notify: ReturnType<typeof vi.fn>;
	beforeEach(() => { vi.useFakeTimers(); notify = vi.fn(); });
	afterEach(() => vi.useRealTimers());

	const seat = (count: number) => {
		const party = new CrazyEights('EIGHTS', notify, config);
		['Alice', 'Bob', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy'].slice(0, count).forEach((name, i) => party.addNewPlayer(name, `s${i}`));
		return party;
	};
	// A started three-player party with known cards.
	const playing = (changes: Partial<EightsRound> = {}) => {
		const party = seat(3);
		party.start();
		party.round = { ...table, ...changes };
		return party;
	};
	const view = (party: CrazyEights, sessionID = 's0') => party.getState(sessionID)!;
	const move = (party: CrazyEights, sessionID: string, sent: unknown) => party.move(sessionID, party.moveNum, sent);
	const goOut = { hands: { 0: ['H5'], 1: ['DK', 'D3'], 2: ['S5', 'S6'] } }; // worth 24 to Alice
	const here = (...sessions: string[]) => () => new Set(sessions);

	describe('starting', () => {
		it('has no round until the host starts', () => {
			const party = seat(3);
			expect(party.getState('s0')).toBeNull();
			party.start();
			expect(view(party)).toMatchObject({ roundNum: 1, turn: 0, me: 0, timeLeft: TURN_SECONDS, drawPileCount: 36 });
			expect(view(party).hand).toHaveLength(5);
		});

		it('needs two players', () => {
			const party = seat(1);
			expect(party.start()).toBe(false);
			expect(party.started).toBe(false);
			expect(party.getState('s0')).toBeNull();
			party.addNewPlayer('Bob', 's1');
			expect(party.start()).toBe(true);
			expect(view(party).hand).toHaveLength(7);
		});

		it('does not deal again when the host presses Start twice', () => {
			const party = playing();
			party.start();
			expect(party.round).toEqual(table);
		});

		it('seats eight at most, and a repeat join keeps its seat', () => {
			const party = seat(9);
			expect(Object.keys(party.players)).toHaveLength(8);
			expect(party.addNewPlayer('Ivy', 's8')).toBe(false);
			expect(party.addNewPlayer('Alice again', 's0')).toBe(true);
			expect(party.players.s0).toMatchObject({ name: 'Alice', pID: 0 });
		});
	});

	describe('moves', () => {
		it('plays a card and passes the turn on', () => {
			const party = playing();
			expect(move(party, 's0', { type: 'play', card: 'H5' })).toBeNull();
			expect(view(party)).toMatchObject({ topCard: 'H5', suit: 'H', turn: 1, legal: { cards: [], draw: false, pass: false } });
			expect(view(party, 's1').legal).toEqual({ cards: ['D5'], draw: true, pass: false });
		});

		it('refuses a move out of turn, from outside the party, or that breaks the rules, changing nothing', () => {
			const party = playing();
			const before = party.toSnapshot();
			expect(move(party, 's1', { type: 'play', card: 'D5' })).toBe('It isn\'t your turn');
			expect(move(party, 'stranger', { type: 'draw' })).toBe('It isn\'t your turn');
			expect(move(party, 's0', { type: 'play', card: 'C9' })).toBe('You can\'t play that card');
			expect(move(party, 's0', null)).toBe('That isn\'t a move');
			expect(party.toSnapshot()).toEqual(before);
		});

		it('refuses the second of two quick taps on Draw', () => {
			const party = playing();
			const { moveNum } = view(party);
			expect(party.move('s0', moveNum, { type: 'draw' })).toBeNull();
			expect(party.move('s0', moveNum, { type: 'draw' })).toBe(STALE_MOVE);
			expect(view(party).hand).toHaveLength(4);
		});

		it.each([undefined, null, '0', NaN, {}])('refuses a move made against %j', moveNum => {
			expect(playing().move('s0', moveNum, { type: 'draw' })).toBe(STALE_MOVE);
		});

		it('refuses moves before the start and after the round', () => {
			expect(seat(2).move('s0', 0, { type: 'draw' })).toBe(STALE_MOVE);
			const party = playing(goOut);
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(move(party, 's0', { type: 'draw' })).toBe(STALE_MOVE);
		});

		it('never accepts a move meant for an earlier round', () => {
			const party = playing(goOut);
			const { moveNum } = view(party);
			move(party, 's0', { type: 'play', card: 'H5' });
			party.nextRound('s0', view(party).moveNum);
			expect(view(party).moveNum).toBeGreaterThan(moveNum);
		});
	});

	it('shows each player their own hand and only counts for everyone else\'s cards', () => {
		const party = playing();
		party.addNewPlayer('Late', 's3');
		for (const [sessionID, own] of [['s0', 0], ['s1', 1], ['s2', 2], ['s3', 3]] as const) {
			const state = view(party, sessionID);
			expect(state.hand).toEqual(table.hands[own] ?? []);
			const sent = JSON.stringify(state);
			const hidden = [...table.drawPile, ...table.discards, ...[0, 1, 2].filter(pID => pID !== own).flatMap(pID => table.hands[pID])];
			for (const secret of [...hidden, 's0', 's1', 's2', 's3']) expect(sent).not.toContain(`"${secret}"`);
		}
		expect(view(party).players.map(({ name, cardCount, inRound }) => [name, cardCount, inRound])).toEqual([['Alice', 3, true], ['Bob', 2, true], ['Cy', 2, true], ['Late', 0, false]]);
		expect(party.getState('stranger')).toBeNull();
	});

	describe('rounds and scores', () => {
		it('scores the round, waits, then deals the next to everyone, starting with the next seat', () => {
			const party = playing(goOut);
			party.addNewPlayer('Late', 's3');
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party)).toMatchObject({ result: { winner: 0, points: 24 }, timeLeft: 0, gameWinner: null });
			expect(party.players.s0.score).toBe(24);
			vi.advanceTimersByTime(10 * 60 * 1000);
			expect(view(party).roundNum).toBe(1);

			const over = view(party).moveNum;
			expect(party.nextRound('stranger', over)).toBe('You are not a player in this game');
			expect(party.nextRound('s2', over)).toBeNull();
			expect(view(party, 's3')).toMatchObject({ roundNum: 2, turn: 1, me: 3 });
			expect(view(party, 's3').hand).toHaveLength(5);
			// A second player pressing it too
			expect(party.nextRound('s1', over)).toBe(STALE_MOVE);
			expect(party.nextRound('s1', over + 1)).toBe(STALE_MOVE);
			expect(party.nextRound('s1', undefined)).toBe(STALE_MOVE);
			expect(view(party).roundNum).toBe(2);
		});

		it('scores nobody for a tie', () => {
			const party = playing({ turnsPlayed: 199, hands: { 0: ['H5', 'D9'], 1: ['D2'], 2: ['S2'] } });
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party).result).toEqual({ winner: null, points: 0 });
			expect(Object.values(party.players).map(p => p.score)).toEqual([0, 0, 0]);
		});

		const finished = () => {
			const party = playing(goOut);
			party.players.s0.score = WINNING_SCORE - 24;
			party.players.s1.score = 40;
			move(party, 's0', { type: 'play', card: 'H5' });
			return party;
		};

		it('ends the game at the winning score', () => {
			const party = finished();
			expect(view(party)).toMatchObject({ gameWinner: 0, winningScore: WINNING_SCORE });
			expect(party.nextRound('s0', view(party).moveNum)).toBe('The game is over');
			party.start();
			expect(view(party).gameWinner).toBe(0);
			expect(party.removePlayer('s0', 1)).toBe('The game is over. Start a new one before removing anyone.');
		});

		it('ignores a next-round press from before a rematch', async () => {
			const party = finished();
			const old = view(party).moveNum;
			await party.restartGame('s0', vi.fn(), here('s0', 's1'));
			party.round = { ...party.round!, result: { winner: 0, points: 0 } };
			expect(party.nextRound('s1', old)).toBe(STALE_MOVE);
			expect(party.nextRound('s1', view(party).moveNum)).toBeNull();
			expect(view(party)).toMatchObject({ gameNum: 2, roundNum: 2 });
		});

		it('starts again for whoever is still here when the host asks', async () => {
			const party = finished();
			const again = async (sessionID: string, ...sessions: string[]) => {
				const cb = vi.fn();
				await party.restartGame(sessionID, cb, here(...sessions));
				return cb.mock.calls[0];
			};
			expect(await again('stranger', 's0', 's1')).toEqual([false, 'Player not found']);
			expect(await again('s1', 's0', 's1')).toEqual([false, 'Only the host can start a new game']);
			expect(await again('s0', 's0')).toEqual([false, 'A new game needs at least 2 players']);
			expect((await again('s0', 's0', 's1'))[0]).toBe(true);
			expect(view(party)).toMatchObject({ gameNum: 2, roundNum: 1, gameWinner: null });
			expect(view(party).players.map(p => [p.name, p.score])).toEqual([['Alice', 0], ['Bob', 0]]);
			expect(await again('s0', 's0', 's1')).toEqual([false, 'The game is still going']);
		});
	});

	describe('with changed rules', () => {
		const withRules = (cardRules: CardRules, count = 3) => {
			const party = new CrazyEights('EIGHTS', notify, { ...config, cardRules });
			for (let i = 0; i < count; i++) party.addNewPlayer(`P${i}`, `s${i}`);
			party.start();
			return party;
		};
		const skipper: CardRules = { ...DEFAULT_RULES, powers: { 5: 'skip', 3: 'reverse' }, handSize: 3, playTo: 1 };

		it('deals by them, sends them to everyone and tells the table what a card did', () => {
			const party = withRules(skipper);
			expect(view(party).hand).toHaveLength(3);
			expect(view(party).rules).toEqual(skipper);
			party.round = { ...table, rules: skipper };
			expect(view(party).lastPlay).toBeNull();
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party, 's1')).toMatchObject({ turn: 2, lastPlay: { player: 0, card: 'H5', missed: 1 } });
		});

		it('lists players in turn order, which a reverse turns round', () => {
			const party = withRules(skipper);
			party.addNewPlayer('Late', 's3');
			party.round = { ...table, rules: skipper, hands: { ...table.hands, 0: ['H3', 'C9'] }, top: 'H4' };
			move(party, 's0', { type: 'play', card: 'H3' });
			expect(view(party).players.map(p => p.pID)).toEqual([2, 1, 0, 3]);
			expect(view(party).turn).toBe(2);
		});

		it('ends the game after one round when that is the rule, but plays on after a tie', () => {
			const party = withRules(skipper);
			party.round = { ...table, rules: skipper, turnsPlayed: 199, hands: { 0: ['H7', 'D9'], 1: ['D2'], 2: ['S2'] } };
			move(party, 's0', { type: 'play', card: 'H7' });
			expect(view(party)).toMatchObject({ gameWinner: null, winningScore: 1 });
			expect(party.nextRound('s0', view(party).moveNum)).toBeNull();
			party.round = { ...table, rules: skipper, ...goOut };
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party).gameWinner).toBe(0);
		});

		it('seats five at most when dealing seven', () => {
			const party = withRules({ ...DEFAULT_RULES, handSize: 7 }, 6);
			expect(Object.keys(party.players)).toHaveLength(5);
			expect(view(party).hand).toHaveLength(7);
		});

		it('keeps them across a restart', () => {
			const party = withRules(skipper);
			const restored = CrazyEights.fromSnapshot(JSON.parse(JSON.stringify(party.toSnapshot())), notify);
			expect(view(restored)).toEqual(view(party));
			expect(view(restored).rules).toEqual(skipper);
		});

		it('plays Crazy Eights when the rules sent are not allowed', () => {
			expect(view(withRules({ powers: { 8: 'steal' } } as unknown as CardRules)).rules).toEqual(DEFAULT_RULES);
		});
	});

	describe('the turn timer', () => {
		it('draws a card for a player who runs out of time, ends their turn and tells the party', () => {
			const party = playing();
			move(party, 's0', { type: 'play', card: 'H5' });
			vi.advanceTimersByTime(TURN_SECONDS * 1000 - 1);
			expect(notify).not.toHaveBeenCalled();
			vi.advanceTimersByTime(1);
			expect(notify).toHaveBeenCalledTimes(1);
			expect(view(party, 's1')).toMatchObject({ turn: 2, hand: ['D5', 'D3', 'C6'], timeLeft: TURN_SECONDS, notice: 'Bob ran out of time.' });
			move(party, 's2', { type: 'play', card: 'S5' });
			expect(view(party).notice).toBeUndefined();
		});

		it('gives one turn one countdown, however many cards are drawn', () => {
			const party = playing();
			move(party, 's0', { type: 'play', card: 'H5' });
			vi.advanceTimersByTime(50_000);
			move(party, 's1', { type: 'draw' });
			expect(view(party).timeLeft).toBe(10);
			vi.advanceTimersByTime(10_000);
			expect(view(party).turn).toBe(2);
		});

		it('finishes a round nobody plays into', () => {
			const party = playing();
			party.start();
			move(party, 's0', { type: 'play', card: 'H5' });
			vi.advanceTimersByTime(TURN_SECONDS * 1000 * 250);
			expect(view(party).result).toBeDefined();
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe('players who have gone', () => {
		it('skips them, without drawing for them', () => {
			const party = playing();
			party.setPresenceProvider(here('s0', 's2'));
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party)).toMatchObject({ turn: 2, notice: 'Bob is away, so their turn was skipped.' });
			expect(party.round!.hands[1]).toEqual(['D5', 'D3']);
		});

		it('moves on when the player everyone is waiting for goes', () => {
			const party = playing();
			party.checkPresence(new Set(['s0', 's1', 's2']));
			party.checkPresence(new Set(['s0', 's1']));
			expect(notify).not.toHaveBeenCalled();
			party.checkPresence(new Set(['s2']));
			expect(view(party)).toMatchObject({ turn: 2, notice: 'Alice is away, so their turn was skipped. Bob is away, so their turn was skipped.' });
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it('waits while everyone is gone, and carries on when someone looks again', () => {
			const party = playing();
			let present = new Set<string>();
			party.setPresenceProvider(() => present);
			party.checkPresence();
			vi.advanceTimersByTime(TURN_SECONDS * 1000 * 5);
			expect(party.round).toEqual(table);
			expect(vi.getTimerCount()).toBe(0);

			present = new Set(['s1']);
			expect(view(party, 's1')).toMatchObject({ turn: 1, timeLeft: TURN_SECONDS });
			expect(notify).toHaveBeenCalledTimes(1);
			view(party, 's1');
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it('deals again when only people waiting to join in are left', () => {
			const party = playing();
			party.players.s0.score = 30;
			party.addNewPlayer('Late', 's3');
			party.setPresenceProvider(here('s3'));
			party.checkPresence();
			expect(notify).toHaveBeenCalledTimes(1);
			expect(view(party, 's3')).toMatchObject({ roundNum: 2, turn: 3, timeLeft: TURN_SECONDS });
			expect(view(party, 's3').hand).toHaveLength(5);
			expect(party.players.s0.score).toBe(30);
		});

		it('deals in someone who joins after everyone else has gone', () => {
			const party = playing();
			party.setPresenceProvider(here('s3'));
			party.checkPresence();
			expect(vi.getTimerCount()).toBe(0);
			party.addNewPlayer('Late', 's3');
			expect(view(party, 's3')).toMatchObject({ roundNum: 2, turn: 3 });
		});

		it('stops at the end of a turn if everyone left during it', () => {
			const party = playing();
			move(party, 's0', { type: 'play', card: 'H5' });
			party.setPresenceProvider(here());
			vi.advanceTimersByTime(TURN_SECONDS * 1000 * 5);
			expect(party.round!.turnsPlayed).toBe(2);
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe('removing a player', () => {
		it('carries on without them, and they can\'t come back', () => {
			const party = playing();
			expect(party.removePlayer('s1', 0)).toMatch(/^Only the host/);
			expect(party.removePlayer('s0', 0)).toBe('You can\'t remove yourself');
			expect(party.removePlayer('s0', 'nobody')).toBe('That player isn\'t in this party');
			expect(party.removePlayer('s0', 1)).toBeNull();
			expect(view(party)).toMatchObject({ turn: 0, notice: 'Bob was removed by the host.' });
			expect(party.getState('s1')).toBeNull();
			expect(party.addNewPlayer('Bob', 's1')).toBe(false);
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(party).turn).toBe(2);
		});

		it('gives the next player a full turn when it was the removed player\'s', () => {
			const party = playing();
			move(party, 's0', { type: 'play', card: 'H5' });
			vi.advanceTimersByTime(30_000);
			party.removePlayer('s0', 1);
			expect(view(party)).toMatchObject({ turn: 2, timeLeft: TURN_SECONDS });
		});

		it('says both when removing someone uncovers a player who is away', () => {
			const party = playing();
			move(party, 's0', { type: 'play', card: 'H5' });
			party.setPresenceProvider(here('s0'));
			party.removePlayer('s0', 1);
			expect(view(party)).toMatchObject({ turn: 0, notice: 'Bob was removed by the host. Cy is away, so their turn was skipped.' });
		});

		it('goes back to the lobby with scores kept when one player is left', () => {
			const party = playing();
			party.players.s0.score = 30;
			party.removePlayer('s0', 1);
			party.removePlayer('s0', 2);
			expect(party.getState('s0')).toBeNull();
			expect(party.started).toBe(false);
			expect(party.lobbyNotice).toBe('Cy was removed by the host. You need at least 2 players to carry on. Scores are saved.');
			expect(vi.getTimerCount()).toBe(0);
			party.addNewPlayer('Dee', 's3');
			party.start();
			expect(view(party).players.map(p => [p.name, p.score])).toEqual([['Alice', 30], ['Dee', 0]]);
		});

		it('deals again when only one player in the round is left but someone is waiting to join in', () => {
			const party = playing();
			party.addNewPlayer('Late', 's3');
			party.removePlayer('s0', 1);
			party.removePlayer('s0', 2);
			expect(party.round!.seats).toEqual([0, 3]);
			expect(view(party, 's3').hand).toHaveLength(7);
			expect(party.players.s0.score).toBe(0);
		});

		it('says so in the lobby before the game starts', () => {
			const party = seat(3);
			party.removePlayer('s0', 1);
			expect(party.lobbyNotice).toBe('Bob was removed by the host.');
		});
	});

	describe('across a restart', () => {
		const restart = (party: CrazyEights) => CrazyEights.fromSnapshot(JSON.parse(JSON.stringify(party.toSnapshot())), notify);

		it('carries on mid-turn with a fresh countdown', () => {
			const party = playing();
			party.removePlayer('s0', 2);
			move(party, 's0', { type: 'draw' });
			vi.advanceTimersByTime(40_000);
			const restored = restart(party);
			expect(view(restored)).toEqual({ ...view(party), timeLeft: TURN_SECONDS });
			expect(restored.wasRemoved('s2')).toBe(true);
			clearTimeout(party.roundTimer!);
			vi.advanceTimersByTime(TURN_SECONDS * 1000);
			expect(view(restored).turn).toBe(1);
			expect(restored.addNewPlayer('Dee', 's3') && restored.players.s3.pID).toBe(3);
		});

		it('keeps a finished round and an unstarted lobby as they were', () => {
			const party = playing(goOut);
			move(party, 's0', { type: 'play', card: 'H5' });
			expect(view(restart(party))).toEqual(view(party));
			expect(restart(seat(2)).getState('s0')).toBeNull();
		});

		// Saved before turn handling moved to TurnGame. A deploy has to restore saves like it.
		it('restores a game saved by an earlier version', () => {
			const save = JSON.parse(JSON.stringify(savedMidTurn));
			const restored = CrazyEights.fromSnapshot(save, notify);
			expect(JSON.parse(JSON.stringify(restored.toSnapshot()))).toEqual(savedMidTurn);
			expect(view(restored)).toMatchObject({ roundNum: 1, moveNum: 3, turn: 0, hand: ['H5', 'C8', 'C9', 'CJ'], timeLeft: TURN_SECONDS });
			expect(view(restored)).toMatchObject({ rules: DEFAULT_RULES, winningScore: WINNING_SCORE, lastPlay: null });
			expect(restored.wasRemoved('s3')).toBe(true);
			expect(move(restored, 's0', { type: 'play', card: 'H5' })).toBeNull();
			expect(view(restored).turn).toBe(1);
		});

		it('saves every field that is part of the game', () => {
			const party = playing();
			const process = ['roundFinishedNotifier', 'roundTimer', 'presentSessions', 'turnEndsAt', 'getPlayer', 'setRoundFinishedNotifier'];
			const state = Object.keys(party).filter(field => !process.includes(field));
			expect(Object.keys(party.toSnapshot())).toEqual(expect.arrayContaining(state));
		});
	});
});
