import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Redis from 'ioredis';
import { VIEWING_WINNER } from '@/constants';
import Game, { DeckUnavailableError } from '@/models/Game';
import { CallbackType, DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import game, { createPartyCode, joinRefusedMessage, partyExists, startGameAsHost } from '@/schema';
import { DeckService, initializeDeckService } from '@/services/deckService';

// A database of its own, flushed before each test. Test files run in parallel.
const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), db: 8 });
const decks = new DeckService(redis);
const noop = () => {};

beforeEach(async () => {
	await redis.flushdb();
	initializeDeckService(decks);
});
afterAll(async () => {
	await redis.flushdb();
	await redis.quit();
});

const makeDeck = (answers: number, prompts = 5, blanks = 1) => ({
	title: 'Tom & Jerry',
	prompts: Array.from({ length: prompts }, (_, i) => `Prompt ${i} ${Array(blanks).fill('_').join(' ')}`),
	answers: Array.from({ length: answers }, (_, i) => `Answer ${i}`),
});
const configFor = (deckID: string, config: Partial<GameConfig> = {}): GameConfig =>
	({ ...DEFAULT_GAME_CONFIG, roundTimer: null, deckID, deckOnly: true, ...config });

const newGame = async (deckID: string, config: Partial<GameConfig> = {}, players = 3) => {
	const created = new Game('DECKS1', 60, vi.fn<CallbackType>(), configFor(deckID, config));
	await created.initialize();
	for (let i = 1; i <= players; i++) created.addNewPlayer(`P${i}`, `s${i}`);
	return created;
};
// Everyone but the judge plays, then the judge picks the first answer. Returns how many couldn't play.
const playRound = (current: Game): number => {
	const round = current.getLatestRound()!;
	let stuck = 0;
	for (const [session, player] of Object.entries(current.players)) {
		if (player.pID === round.roundJudge!.pID) continue;
		const cb = vi.fn<CallbackType>();
		current.playCard(player.cards.slice(0, round.QCard!.numAnswers).map((c: any) => c.id), session, cb);
		if (cb.mock.calls[0][0] === false) stuck++;
	}
	const judge = Object.keys(current.players).find(s => current.players[s].pID === round.roundJudge!.pID)!;
	if (!stuck) current.judgeSelectCard(judge, round.otherPlayerCards![0].id, noop);
	return stuck;
};
const rematch = async (current: Game) => {
	const cb = vi.fn<CallbackType>();
	await current.restartGame('s1', cb);
	return cb;
};
const allAnswers = (current: Game) => [...current.ACardDeck, ...Object.values(current.players).flatMap(p => p.cards)];

describe('dealing a player-made deck', () => {
	it('deals only that deck when asked to', async () => {
		const { id } = await decks.create(makeDeck(39));
		const current = await newGame(id);
		expect(current.QCardDeck).toHaveLength(5);
		expect(allAnswers(current)).toHaveLength(39);
		expect([...current.QCardDeck, ...allAnswers(current)].every(c => c.expansion === 'Custom')).toBe(true);
	});

	it('mixes the deck with the chosen packs otherwise, with no card id twice', async () => {
		const { id } = await decks.create(makeDeck(1, 1)); // too small on its own, fine as an extra
		const current = await newGame(id, { deckOnly: false });
		const from = (cards: { expansion: string }[]) => cards.filter(c => c.expansion === 'Custom').length;
		expect(from(current.QCardDeck)).toBe(1);
		expect(from(allAnswers(current))).toBe(1);
		expect(allAnswers(current).length).toBeGreaterThan(100);
		const ids = allAnswers(current).map(c => c.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('refuses a deck that is missing or was taken down, rather than dealing the base game', async () => {
		await expect(newGame('0123456789abcdef', { deckOnly: false })).rejects.toThrow(DeckUnavailableError);
		const { id } = await decks.create(makeDeck(39));
		await decks.remove(id);
		await expect(newGame(id)).rejects.toThrow(/no longer available/);
	});

	it('refuses when decks cannot be read', async () => {
		initializeDeckService({ loadForGame: async () => { throw new Error('redis down'); } } as unknown as DeckService);
		await expect(newGame('0123456789abcdef')).rejects.toThrow("Couldn't load the deck. Try again.");
	});

	it.each([
		['one prompt short', makeDeck(39, 4), 10],
		['one answer short', makeDeck(38), 10],
		['one answer short for bigger hands', makeDeck(68), 20],
	])('refuses to play a deck on its own when it is %s', async (_case, deck, handSize) => {
		const { id } = await decks.create(deck);
		await expect(newGame(id, { handSize })).rejects.toThrow(/too small to play on its own/);
	});

	it('seats three players with the smallest deck allowed, and no fourth', async () => {
		const { id } = await decks.create(makeDeck(39));
		const current = await newGame(id, {}, 4);
		expect(Object.keys(current.players)).toEqual(['s1', 's2', 's3']);
		expect(current.ACardDeck).toHaveLength(9);
	});

	it('counts cards on the table when someone joins mid-round', async () => {
		const { id } = await decks.create(makeDeck(52, 5, 3));
		const current = await newGame(id);
		const round = current.getLatestRound()!;
		for (const session of ['s1', 's2', 's3']) {
			const player = current.players[session];
			if (player.pID !== round.roundJudge!.pID) current.playCard(player.cards.slice(0, 3).map((c: any) => c.id), session, noop);
		}
		expect(current.addNewPlayer('Late', 's4')).toBe(true);
		expect(current.addNewPlayer('Later', 's5')).toBe(false);
	});
});

it('counts Packing Heat extras in hands when someone joins', async () => {
	const { id } = await decks.create(makeDeck(52, 5, 3));
	const current = await newGame(id, { winningScore: 50, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, packingHeat: true } });
	current.getLatestRound(); // deals the two extras
	expect(current.addNewPlayer('Late', 's4')).toBe(true);
	expect(current.addNewPlayer('Later', 's5')).toBe(false);
	for (let i = 0; i < 20; i++) {
		expect(playRound(current)).toBe(0);
		current.endRound(noop);
	}
});

// With nothing to spare, hands here ran short of a Pick 3 within a few rounds and the game stuck.
describe('the smallest decks stay playable', () => {
	it.each([[3, 5], [3, 10], [6, 10], [3, 20]])('%i players with %i-card hands, every prompt a Pick 3', async (players, handSize) => {
		const { id } = await decks.create(makeDeck(players * (handSize + 3), 5, 3));
		for (const packingHeat of [false, true]) {
			const current = await newGame(id, { handSize, winningScore: 50, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, packingHeat } }, players);
			expect(Object.keys(current.players)).toHaveLength(players);
			for (let i = 0; i < 40; i++) {
				expect(playRound(current)).toBe(0);
				current.endRound(noop);
			}
		}
	});

	it('stay playable with Packing Heat when someone keeps missing turns', async () => {
		const { id } = await decks.create(makeDeck(39, 5, 3));
		const current = await newGame(id, { enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, packingHeat: true } });
		for (let i = 0; i < 20; i++) {
			current.getLatestRound(); // deals the extras; nobody plays
			current.endRound(noop);
		}
		expect(Math.max(...Object.values(current.players).map(p => p.cards.length))).toBe(11);
		expect(playRound(current)).toBe(0);
	});
});

describe('rematches with a player-made deck', () => {
	const finished = async (deckID: string, players = 3) => {
		const current = await newGame(deckID, { winningScore: 1 }, players);
		expect(playRound(current)).toBe(0);
		expect(current.getGameWinners()).not.toBeNull();
		return current;
	};

	it('pick up edits, which the game being played does not', async () => {
		const { id, editKey } = await decks.create(makeDeck(39));
		const current = await finished(id);
		await decks.update(id, editKey, { ...makeDeck(45), title: 'Renamed' });
		expect(current.deckTitle).toBe('Tom & Jerry');
		expect(allAnswers(current).length).toBeLessThan(45 - 3);

		expect(await rematch(current)).toHaveBeenCalledWith(true, 'New game started');
		expect(current.deckTitle).toBe('Renamed');
		expect(allAnswers(current)).toHaveLength(45);
	});

	it('are refused once the deck is gone, leaving the finished game as it was', async () => {
		const { id } = await decks.create(makeDeck(39));
		const current = await finished(id);
		await decks.remove(id);
		const before = JSON.stringify(current.toSnapshot());
		expect(await rematch(current)).toHaveBeenCalledWith(false, expect.stringMatching(/no longer available/));
		expect(JSON.stringify(current.toSnapshot())).toBe(before);
		expect(current.getLatestRound()!.roundState).toBe(VIEWING_WINNER);
	});

	it('are refused when an edit left too few answers for everyone here', async () => {
		const { id, editKey } = await decks.create(makeDeck(52));
		const current = await finished(id, 4);
		await decks.update(id, editKey, makeDeck(51));
		expect(await rematch(current)).toHaveBeenCalledWith(false, expect.stringMatching(/enough answers/));
		expect(current.gameNum).toBe(1);
	});
});

it('brings the deck back after a restart without reading it again', async () => {
	const { id } = await decks.create(makeDeck(39));
	const current = await newGame(id);
	await redis.flushdb();
	const restored = Game.fromSnapshot(JSON.parse(JSON.stringify(current.toSnapshot())), noop);
	expect(restored.deckTitle).toBe('Tom & Jerry');
	expect(restored.gameConfig).toMatchObject({ deckID: id, deckOnly: true, packs: [] });
	expect(restored.ACardDeck).toEqual(current.ACardDeck);
});

describe('parties with a player-made deck', () => {
	it('tell the lobby which deck is in play', async () => {
		const { id } = await decks.create(makeDeck(39));
		const code = createPartyCode();
		await game.joinGame(code, 's1', 'Alice', configFor(id));
		expect((await game.getLobbyState(code, 'visitor', noop)).deck).toEqual({ id, title: 'Tom & Jerry', only: true });

		const plain = createPartyCode();
		await game.joinGame(plain, 's1', 'Alice');
		expect((await game.getLobbyState(plain, 's1', noop)).deck).toBeUndefined();
	});

	it('keep their code when the deck fails to load, so the host can try again without it', async () => {
		const code = createPartyCode();
		await expect(game.joinGame(code, 's1', 'Alice', configFor('0123456789abcdef'))).rejects.toThrow(DeckUnavailableError);
		expect(partyExists(code)).toBe(true);
		expect((await game.getLobbyState(code, 's1', noop)).players).toEqual([]);
		expect(await game.joinGame(code, 's1', 'Alice')).toBe(true);
	});

	it('blame the deck, not the packs, when nobody else fits', async () => {
		const { id } = await decks.create(makeDeck(39));
		const code = createPartyCode();
		for (const s of ['s1', 's2', 's3']) expect(await game.joinGame(code, s, s, configFor(id))).toBe(true);
		expect(await game.joinGame(code, 's4', 's4')).toBe(false);
		expect(joinRefusedMessage(code)).not.toMatch(/packs/);
	});

	it('count one play each, however often the host presses Start', async () => {
		const { id } = await decks.create(makeDeck(39));
		const countPlay = vi.spyOn(decks, 'countPlay');
		const code = createPartyCode();
		for (const s of ['s1', 's2', 's3']) await game.joinGame(code, s, s, configFor(id));
		const here = new Set(['s1', 's2', 's3']);
		expect(startGameAsHost(code, 's2', here)).toBe(false);
		expect(countPlay).not.toHaveBeenCalled();
		startGameAsHost(code, 's1', here);
		startGameAsHost(code, 's1', here);
		expect(countPlay).toHaveBeenCalledTimes(1);
		await countPlay.mock.results[0].value;
		expect(await redis.hget('decks:plays', id)).toBe('1');
	});

	it('start even when the play cannot be counted', async () => {
		const { id } = await decks.create(makeDeck(39));
		const code = createPartyCode();
		await game.joinGame(code, 's1', 'Alice', configFor(id));
		vi.spyOn(decks, 'countPlay').mockRejectedValueOnce(new Error('redis down'));
		expect(startGameAsHost(code, 's1', new Set(['s1']))).toBe(true);
	});
});
