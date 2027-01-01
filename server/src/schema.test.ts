import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Redis from 'ioredis';
import { DEFAULT_GAME_CONFIG } from '@/models/types';
import game, { checkGameForAdvancement, createPartyCode, getPublicState, IDLE_GAME_TTL_MS, JOIN_DECK_EMPTY_MESSAGE, joinIgnoresRules, partyExists, PARTY_CODE_ALPHABET, PARTY_RESERVATION_MS, removePlayer, restoreGames, saveGames, startGameAsHost, sweepIdleGames, wasRemoved } from '@/schema';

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
		expect(await game.getLobbyState('no-such-party', 'sess-1', noop)).toEqual({ exists: false, players: [], playerIDs: [], currentPlayer: null, started: false, hostName: null, isHost: false });
	});
});

describe('joining a party', () => {
	it('reports a seated player', async () => {
		expect(await game.joinGame('joinA', 'join-1', 'Alice')).toBe(true);
	});

	it("reports a player the deck can't deal a hand, and leaves them out of the lobby", async () => {
		// Big hands drain the deck within a few dozen joins.
		const bigHands = { ...DEFAULT_GAME_CONFIG, handSize: 20 };
		let joins = 0;
		while (joins < 1000 && await game.joinGame('joinB', `join-${joins}`, `P${joins}`, bigHands)) joins++;
		expect(joins).toBeGreaterThan(0);
		expect(joins).toBeLessThan(1000);
		const lobby = await game.getLobbyState('joinB', `join-${joins}`, noop);
		expect(lobby.players).toHaveLength(joins);
		expect(lobby.currentPlayer).toBeNull();
	});

	it('gives the player a message that says what to do', () => {
		expect(JOIN_DECK_EMPTY_MESSAGE).toMatch(/new party with more packs/);
	});

	// The socket handler asks joinIgnoresRules first to tell a late joiner their rules were dropped.
	it('keeps the first join\'s house rules and ignores later ones', async () => {
		expect(joinIgnoresRules('joinC', 'join-1')).toBe(false);
		await game.joinGame('joinC', 'join-1', 'Alice', { ...DEFAULT_GAME_CONFIG, winningScore: 3 });
		// Alice joining again (a double-click) isn't a late joiner; Bob is.
		expect(joinIgnoresRules('joinC', 'join-1')).toBe(false);
		expect(joinIgnoresRules('joinC', 'join-2')).toBe(true);
		await game.joinGame('joinC', 'join-2', 'Bob', { ...DEFAULT_GAME_CONFIG, winningScore: 7 });
		const round = await game.getPlayerRoundState('joinC', 'join-2');
		expect(round?.gameConfig?.winningScore).toBe(3);
	});
});

describe('advancing a round without a dropped player', () => {
	const sessions = ['adv-1', 'adv-2', 'adv-3', 'adv-4'];

	// Four players: the judge, two who play, and one whose connection drops before playing.
	const setUp = async (code: string) => {
		for (const [i, s] of sessions.entries()) await game.joinGame(code, s, `P${i}`);
		const states = await Promise.all(sessions.map(s => game.getPlayerRoundState(code, s)));
		const judge = sessions[states.findIndex(st => st?.roundRole === 'judge')];
		const players = sessions.filter(s => s !== judge);
		const [dropped, ...playing] = players;
		for (const s of playing) {
			const st = (await game.getPlayerRoundState(code, s))!;
			await game.playCard(code, st.cards!.slice(0, st.QCard?.numAnswers || 1).map(c => c.id), s, noop);
		}
		const roundState = async () => (await game.getPlayerRoundState(code, judge))?.roundState;
		return { judge, dropped, roundState };
	};

	it('waits while the dropped player is still within the grace period', async () => {
		const { dropped, roundState } = await setUp('advWait');
		checkGameForAdvancement('advWait', new Set(sessions)); // dropped player still counts as present
		expect(await roundState()).toBe('judge-waiting'); // the judge's view while cards are still coming in
		expect(dropped).toBeDefined();
	});

	it('moves to judging once the dropped player is no longer present', async () => {
		const { dropped, roundState } = await setUp('advGone');
		checkGameForAdvancement('advGone', new Set(sessions.filter(s => s !== dropped)));
		expect(await roundState()).toBe('judge-selecting');
	});
});

describe('party codes', () => {
	it('makes six characters from the read-aloud alphabet, and reserves them', () => {
		const code = createPartyCode();
		expect(code).toMatch(new RegExp(`^[${PARTY_CODE_ALPHABET}]{6}$`));
		expect(code).not.toMatch(/[01oil]/);
		expect(partyExists(code)).toBe(true);
	});

	// Codes come from players, and every plain object has properties with these names.
	it.each(['constructor', '__proto__'])('finds no party for the code %s', async (code) => {
		expect(partyExists(code)).toBe(false);
		expect(wasRemoved(code, 'sess-1')).toBe(false);
		expect(startGameAsHost(code, 'sess-1', new Set())).toBe(false);
		expect(getPublicState(code)).toMatchObject({ exists: false });
		expect(await game.getLobbyState(code, 'sess-1', noop)).toMatchObject({ exists: false });
		expect(await game.getPlayerRoundState(code, 'sess-1')).toBeNull();
	});

	it('picks another code when one is already taken', async () => {
		const always = (value: number) => () => value;
		const first = createPartyCode(Date.now(), always(0)); // 'aaaaaa'
		expect(first).toBe('aaaaaa');
		const draws = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
		expect(createPartyCode(Date.now(), () => draws.shift() ?? 1)).toBe('bbbbbb');
	});

	it('gives up after ten taken codes instead of looping forever', () => {
		createPartyCode(Date.now(), () => 2); // 'cccccc'
		expect(() => createPartyCode(Date.now(), () => 2)).toThrow('Could not find a free party code');
	});

	it('never hands out the code of a running game', async () => {
		await game.joinGame('dddddd', 'sess-1', 'Alice');
		const draws = [...Array(6).fill(3), ...Array(6).fill(4)];
		expect(createPartyCode(Date.now(), () => draws.shift() ?? 4)).toBe('eeeeee');
	});

	it('knows nothing of a code it never handed out', () => {
		expect(partyExists('zzzzzz')).toBe(false);
		expect(partyExists('')).toBe(false);
	});

	it('frees an unjoined code after the reservation lapses', () => {
		const now = Date.now();
		const code = createPartyCode(now, () => 5); // 'ffffff'
		expect(partyExists(code, now + PARTY_RESERVATION_MS - 1)).toBe(true);
		expect(partyExists(code, now + PARTY_RESERVATION_MS)).toBe(false);
		// And it can be handed out again once pruned.
		expect(createPartyCode(now + PARTY_RESERVATION_MS, () => 5)).toBe(code);
	});

	it('keeps a party once the host joins, past the reservation', async () => {
		const now = Date.now();
		const code = createPartyCode(now, () => 6); // 'gggggg'
		await game.joinGame(code, 'sess-1', 'Alice');
		expect(partyExists(code, now + PARTY_RESERVATION_MS * 2)).toBe(true);
		expect((await game.getLobbyState(code, 'sess-1', noop)).exists).toBe(true);
	});

	it('reports a reserved code with no players yet as an existing, empty party', async () => {
		const code = createPartyCode(Date.now(), () => 7); // 'hhhhhh'
		expect(await game.getLobbyState(code, 'sess-1', noop)).toMatchObject({ exists: true, players: [] });
	});
});

// Last in the file: a sweep far in the future also clears the games the tests above left behind.
describe('removing idle games', () => {
	afterEach(() => vi.useRealTimers());

	// Each test sweeps from its own starting time, so empty clocks from one never reach another.
	let t = 10 * IDLE_GAME_TTL_MS;
	const nextStart = () => (t += 10 * IDLE_GAME_TTL_MS);
	const nobody = () => new Set<string>();

	it('keeps a game while any of its players is present', async () => {
		await game.joinGame('idleA', 'idle-a1', 'Alice');
		await game.joinGame('idleA', 'idle-a2', 'Bob');
		const start = nextStart();
		const bobHere = new Set(['idle-a2', 'someone-else']);
		expect(sweepIdleGames(() => bobHere, start)).not.toContain('idleA');
		expect(sweepIdleGames(() => bobHere, start + 2 * IDLE_GAME_TTL_MS)).not.toContain('idleA');
		expect(partyExists('idleA')).toBe(true);
	});

	it('removes a game once it has been empty for the full idle time, and not a moment before', async () => {
		await game.joinGame('idleB', 'idle-b1', 'Alice');
		const start = nextStart();
		expect(sweepIdleGames(nobody, start)).not.toContain('idleB');
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS - 1)).not.toContain('idleB');
		expect(partyExists('idleB')).toBe(true);
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).toContain('idleB');
		expect(partyExists('idleB')).toBe(false);
		expect(await game.getLobbyState('idleB', 'idle-b1', noop)).toMatchObject({ exists: false, players: [] });
		expect(await game.getPlayerRoundState('idleB', 'idle-b1')).toBeNull();
	});

	it('starts the idle clock over when a player comes back', async () => {
		await game.joinGame('idleC', 'idle-c1', 'Alice');
		const start = nextStart();
		sweepIdleGames(nobody, start);
		sweepIdleGames(() => new Set(['idle-c1']), start + IDLE_GAME_TTL_MS / 2); // Alice drops back in
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).not.toContain('idleC');
		expect(sweepIdleGames(nobody, start + 2 * IDLE_GAME_TTL_MS)).toContain('idleC');
	});

	it('removes a finished game the same way', async () => {
		const happyEnding = { ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, happyEnding: true } };
		await game.joinGame('idleD', 'idle-d1', 'Alice', happyEnding);
		await game.joinGame('idleD', 'idle-d2', 'Bob');
		await game.getPlayerRoundState('idleD', 'idle-d1');
		const ended = vi.fn();
		await game.endGameWithHaiku('idleD', 'idle-d1', ended);
		expect(ended).toHaveBeenCalledWith(true, expect.anything());
		const start = nextStart();
		sweepIdleGames(nobody, start);
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).toContain('idleD');
	});

	it('cancels the round timer of a game it removes', async () => {
		vi.useFakeTimers();
		for (const s of ['idle-e1', 'idle-e2', 'idle-e3']) await game.joinGame('idleE', s, s);
		await game.getPlayerRoundState('idleE', 'idle-e1'); // starts the first round and its timer
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		const start = nextStart();
		sweepIdleGames(nobody, start);
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).toContain('idleE');
		expect(vi.getTimerCount()).toBe(0);
	});

	it('refuses in-game actions for a removed party instead of bringing it back', async () => {
		await game.joinGame('idleF', 'idle-f1', 'Alice');
		const start = nextStart();
		sweepIdleGames(nobody, start);
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).toContain('idleF');
		const cb = vi.fn();
		await game.playCard('idleF', 1, 'idle-f1', cb);
		await game.judgeSelectCard('idleF', 1, 'idle-f1', cb);
		await game.shuffleCards('idleF', 0, 1, 'idle-f1', cb);
		await game.endRound('idleF', 'idle-1', cb);
		await game.discardCard('idleF', 1, 'idle-f1', cb);
		await game.rebootHand('idleF', 'idle-f1', cb);
		await game.endGameWithHaiku('idleF', 'idle-f1', cb);
		expect(cb).toHaveBeenCalledTimes(7);
		expect(cb.mock.calls.every(([ok, message]) => ok === false && message === 'Game not found')).toBe(true);
		expect(partyExists('idleF')).toBe(false);
	});

	it('counts play between two sweeps as activity', async () => {
		await game.joinGame('idleG', 'idle-g1', 'Alice');
		const start = nextStart();
		sweepIdleGames(nobody, start);
		// Alice comes back and plays between sweeps, then leaves before the next one.
		await game.getPlayerRoundState('idleG', 'idle-g1');
		expect(sweepIdleGames(nobody, start + IDLE_GAME_TTL_MS)).not.toContain('idleG');
		expect(sweepIdleGames(nobody, start + 2 * IDLE_GAME_TTL_MS)).toContain('idleG');
	});

	it('checks each party against its own players, not everyone on the site', async () => {
		await game.joinGame('idleH', 'idle-h1', 'Alice');
		await game.joinGame('idleI', 'idle-h1', 'Alice'); // Alice moved on to another party
		const inPartyI = (code: string) => new Set(code === 'idleI' ? ['idle-h1'] : []);
		const start = nextStart();
		sweepIdleGames(inPartyI, start);
		const removed = sweepIdleGames(inPartyI, start + IDLE_GAME_TTL_MS);
		expect(removed).toContain('idleH');
		expect(removed).not.toContain('idleI');
	});
});

describe('removing a player', () => {
	const everyone = new Set(['kick-1', 'kick-2', 'kick-3', 'kick-4']);
	const setUp = async (code: string) => {
		for (const s of everyone) await game.joinGame(code, s, `Name ${s}`);
		startGameAsHost(code, 'kick-1', everyone);
	};

	it('takes them out of the lobby list and tells them, without showing them the party', async () => {
		await setUp('kickA');
		const lobby = await game.getLobbyState('kickA', 'kick-1', noop, undefined, everyone);
		expect(lobby.playerIDs).toEqual([0, 1, 2, 3]);
		expect(removePlayer('kickA', 'kick-1', lobby.playerIDs[1], everyone)).toBeNull();

		expect(await game.getLobbyState('kickA', 'kick-1', noop, undefined, everyone)).toMatchObject({
			players: ['Name kick-1', 'Name kick-3', 'Name kick-4'],
			playerIDs: [0, 2, 3],
			notice: undefined, // the game is on, so only the round's notice says it
		});
		expect(await game.getLobbyState('kickA', 'kick-2', noop, undefined, everyone)).toMatchObject({ exists: true, removed: true, players: [], hostName: null, started: false });
	});

	it('says who was removed when the party is still in the lobby', async () => {
		for (const s of everyone) await game.joinGame('kickF', s, `Name ${s}`);
		removePlayer('kickF', 'kick-1', 1, everyone);
		expect((await game.getLobbyState('kickF', 'kick-3', noop, undefined, everyone)).notice).toBe('Name kick-2 was removed by the host.');
	});

	it('blocks them from that party only', async () => {
		await setUp('kickB');
		removePlayer('kickB', 'kick-1', 1, everyone);
		expect(wasRemoved('kickB', 'kick-2')).toBe(true);
		expect(await game.joinGame('kickB', 'kick-2', 'New name')).toBe(false);
		expect(await game.joinGame('kickC', 'kick-2', 'New name')).toBe(true);
		expect(wasRemoved('no-such-party', 'kick-2')).toBe(false);
	});

	it('refuses anyone but the host, and an unknown party', async () => {
		await setUp('kickD');
		expect(removePlayer('kickD', 'kick-2', 2, everyone)).toMatch(/Only the host/);
		expect(removePlayer('no-such-party', 'kick-1', 1, everyone)).toBe('Game not found');
	});

	it('lets only seated players end a round', async () => {
		await setUp('kickE');
		const roundNum = async () => (await game.getPlayerRoundState('kickE', 'kick-1'))?.roundNum;
		expect(await roundNum()).toBe(1);
		removePlayer('kickE', 'kick-1', 1, everyone);
		for (const outsider of ['kick-2', 'never-joined']) {
			const cb = vi.fn();
			await game.endRound('kickE', outsider, cb);
			expect(cb).toHaveBeenCalledWith(false, 'You are not a player in this game');
		}
		expect(await roundNum()).toBe(1);
		await game.endRound('kickE', 'kick-3', noop);
		expect(await roundNum()).toBe(2);
	});
});

describe('saving games for a restart', () => {
    // A database of its own, emptied before each test.
    const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), db: 11 });
    beforeEach(async () => { await redis.flushdb(); });
    afterAll(async () => { await redis.quit(); });

    it('saves each game and party code with an expiry, and restores them once', async () => {
        await game.joinGame('saveA', 'sess-1', 'Alice');
        await game.joinGame('saveA', 'sess-2', 'Bob');
        const code = createPartyCode();
        expect(await saveGames(redis)).toBeGreaterThan(0);

        const ttl = await redis.pttl('game:saveA');
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(IDLE_GAME_TTL_MS);
        expect(await redis.pttl(`party-reservation:${code}`)).toBeLessThanOrEqual(PARTY_RESERVATION_MS);

        const notify = vi.fn();
        const { partyCodes, sessionIDs } = await restoreGames(redis, () => notify);
        expect(partyCodes).toContain('saveA');
        expect(sessionIDs).toEqual(expect.arrayContaining(['sess-1', 'sess-2']));
        expect(partyExists(code)).toBe(true);
        expect((await game.getLobbyState('saveA', 'sess-2', noop)).players).toEqual(['Alice', 'Bob']);
        // Claimed: a second start doesn't bring them back again.
        expect(await redis.keys('game:*')).toEqual([]);
        expect(await redis.keys('party-reservation:*')).toEqual([]);
    });

    it('stops round timers when saving, so no round moves on after its snapshot', async () => {
        await game.joinGame('saveC', 'sess-1', 'Alice');
        await game.joinGame('saveC', 'sess-2', 'Bob');
        await game.joinGame('saveC', 'sess-3', 'Cara');
        startGameAsHost('saveC', 'sess-1', new Set(['sess-1', 'sess-2', 'sess-3']));
        const set = vi.spyOn(globalThis, 'setTimeout');
        expect(await game.getPlayerRoundState('saveC', 'sess-1')).not.toBeNull(); // starts round 1 and its timer
        const roundTimer = set.mock.results.at(-1)?.value;
        set.mockRestore();
        expect(roundTimer).toBeDefined();

        const clear = vi.spyOn(globalThis, 'clearTimeout');
        await saveGames(redis);
        expect(clear).toHaveBeenCalledWith(roundTimer);
        clear.mockRestore();
    });

    it('saves a game nobody is seated in yet as just its party code', async () => {
        // The first join creates the game and is still loading its decks.
        const joining = game.joinGame('saveD', 'sess-1', 'Alice');
        await saveGames(redis);
        await joining;
        expect(await redis.exists('game:saveD')).toBe(0);
        expect(await redis.pttl('party-reservation:saveD')).toBeGreaterThan(0);
    });

    it('skips a save it cannot read, and restores the rest', async () => {
        await game.joinGame('saveB', 'sess-1', 'Alice');
        await saveGames(redis);
        await redis.set('game:broken', '{not json');

        const { partyCodes } = await restoreGames(redis, () => noop);
        expect(partyCodes).toContain('saveB');
        expect(partyCodes).not.toContain('broken');
        expect(partyExists('broken')).toBe(false);
    });

    it('restores nothing when nothing was saved', async () => {
        expect(await restoreGames(redis, () => noop)).toEqual({ partyCodes: [], sessionIDs: [] });
    });
});

describe('watching a party from a shared screen', () => {
	it('says an unknown code does not exist, and a code handed out but unjoined does', () => {
		expect(getPublicState('nosuchtv')).toEqual({ exists: false, players: [], hostName: null, started: false, round: null });
		expect(getPublicState(createPartyCode()).exists).toBe(true);
	});

	it('shows the lobby without starting a round, seating anyone or becoming host', async () => {
		for (const [s, name] of [['tv-1', 'Alice'], ['tv-2', 'Bob'], ['tv-3', 'Cat']]) await game.joinGame('tvA', s, name);
		const state = getPublicState('tvA', new Set(['tv-watcher', 'tv-1', 'tv-2', 'tv-3']));
		expect(state).toMatchObject({ exists: true, players: ['Alice', 'Bob', 'Cat'], hostName: 'Alice', started: false, round: null });
		expect(getPublicState('tvA', new Set(['tv-watcher'])).hostName).toBe('Alice'); // falls back to the first seat, never the screen
		expect((await game.getLobbyState('tvA', 'tv-watcher', noop)).currentPlayer).toBeNull();
	});

	it('shows the round once the host starts', async () => {
		for (const [s, name] of [['tvb-1', 'Alice'], ['tvb-2', 'Bob'], ['tvb-3', 'Cat']]) await game.joinGame('tvB', s, name);
		startGameAsHost('tvB', 'tvb-1', new Set(['tvb-1', 'tvb-2', 'tvb-3']));
		const state = getPublicState('tvB');
		expect(state.started).toBe(true);
		expect(state.round).toMatchObject({ roundNum: 1, answersExpected: 2 });
	});

	it('does not keep an abandoned party alive', async () => {
		await game.joinGame('tvC', 'tvc-1', 'Alice');
		const start = 1000 * IDLE_GAME_TTL_MS;
		const onlyTheTv = () => new Set(['tvc-watcher']);
		sweepIdleGames(onlyTheTv, start);
		getPublicState('tvC', onlyTheTv());
		expect(sweepIdleGames(onlyTheTv, start + IDLE_GAME_TTL_MS)).toContain('tvC');
		expect(getPublicState('tvC').exists).toBe(false);
	});
});
