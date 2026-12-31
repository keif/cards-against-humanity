import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Redis from 'ioredis';
import Game from '@/models/Game';
import Party from '@/models/Party';
import { CallbackType, DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import game, { askForFish, checkGameForAdvancement, getEightsState, getFishState, getPublicState, joinRefusedMessage, nextEightsRound, partyExists, playEightsMove, removePlayer, restoreGames, saveGames, startGameAsHost, startRefusedMessage, sweepIdleGames, IDLE_GAME_TTL_MS } from '@/schema';
import { DEFAULT_RULES } from '@/games/crazyEights/rules';
import { normalizeGameConfig } from '@/utils/gameConfig';

const noop = () => {};

// A party playing something other than the prompt game, with only what Party asks for.
class OtherGame extends Party {
	checkPresence = vi.fn();
	restartGame = vi.fn(async (_sessionID: string, cb: CallbackType) => cb(true, 'restarted'));
	async initialize() {}
	addNewPlayer(name: string, sessionID: string) {
		this.players[sessionID] ??= { name, pID: this.nextPID++, score: 0 };
		return true;
	}
	removePlayer(_host: string, pID: unknown) {
		const sessionID = Object.keys(this.players).find(s => this.players[s].pID === pID);
		if (!sessionID) return 'not here';
		delete this.players[sessionID];
		this.removedSessions.add(sessionID);
		return null;
	}
	toSnapshot() {
		return { partyCode: this.partyCode, gameConfig: this.gameConfig, players: this.players };
	}
}

describe('game types', () => {
	const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), db: 7 });
	beforeEach(async () => { await redis.flushdb(); });
	afterEach(() => vi.restoreAllMocks());
	afterAll(async () => { await redis.quit(); });

	const send = (gameType: unknown) => normalizeGameConfig({ ...DEFAULT_GAME_CONFIG, game: gameType } as GameConfig);

	it.each([undefined, null, '', 'crazyeights', 'PROMPTS', 1, ['prompts'], { game: 'prompts' }, '__proto__'])('plays the original game when sent %j', sent => {
		expect(send(sent).game).toBe('prompts');
	});

	it('tells the lobby which game the party plays, once someone has joined', async () => {
		expect((await game.getLobbyState('typeA', 'type-1', noop)).game).toBeUndefined();
		await game.joinGame('typeA', 'type-1', 'Alice', { ...DEFAULT_GAME_CONFIG, game: 'no-such-game' } as unknown as GameConfig);
		expect((await game.getLobbyState('typeA', 'type-1', noop)).game).toBe('prompts');
	});

	describe('saves', () => {
		// Save a real party, then rewrite its stored game type as another version would have left it.
		const saveAs = async (code: string, gameType?: string) => {
			await game.joinGame(code, 'type-1', 'Alice');
			await saveGames(redis);
			const saved = JSON.parse((await redis.get(`game:${code}`))!);
			expect(saved.gameConfig.game).toBe('prompts');
			await redis.flushdb();
			await redis.set(`game:${code}-2`, JSON.stringify({ ...saved, gameConfig: { ...saved.gameConfig, game: gameType } }));
			return restoreGames(redis, () => noop);
		};

		it('restores one from before game types existed as the original game', async () => {
			expect((await saveAs('typeB')).partyCodes).toEqual(['typeB-2']);
			expect(await game.getLobbyState('typeB-2', 'type-1', noop)).toMatchObject({ game: 'prompts', players: ['Alice'] });
		});

		it('skips one for a game this version does not know', async () => {
			expect((await saveAs('typeC', 'from-the-future')).partyCodes).toEqual([]);
			expect(partyExists('typeC-2')).toBe(false);
		});
	});

	describe('a Crazy Eights party', () => {
		const eights = { ...DEFAULT_GAME_CONFIG, game: 'crazyEights' } as GameConfig;
		const everyone = new Set(['type-1', 'type-2']);
		const open = async (code: string) => {
			await game.joinGame(code, 'type-1', 'Alice', eights);
			// The party's game is fixed by its first player.
			await game.joinGame(code, 'type-2', 'Bob', DEFAULT_GAME_CONFIG);
			expect(await game.getLobbyState(code, 'type-2', noop)).toMatchObject({ game: 'crazyEights', cardRules: DEFAULT_RULES });
		};

		it('starts, plays and refuses, with nothing for the other game\'s screens', async () => {
			await open('eightsA');
			expect(getEightsState('eightsA', 'type-1', everyone)).toBeNull();
			startGameAsHost('eightsA', 'type-1', everyone);
			const state = getEightsState('eightsA', 'type-1', everyone)!;
			expect(state).toMatchObject({ turn: 0, isHost: true, hostName: 'Alice' });
			expect(await game.getPlayerRoundState('eightsA', 'type-1', everyone)).toBeNull();
			expect(getPublicState('eightsA', everyone)).toMatchObject({ game: 'crazyEights', round: null });

			expect(playEightsMove('eightsA', 'type-2', state.moveNum, { type: 'draw' })).toBe('It isn\'t your turn');
			expect(playEightsMove('eightsA', 'type-1', state.moveNum, { type: 'draw' })).toBeNull();
			expect(getEightsState('eightsA', 'type-1', everyone)!.hand).toHaveLength(8);
			expect(nextEightsRound('eightsA', 'type-1', 1)).toBe('The game has moved on');
		});

		it('tells the lobby about changed rules, once they are checked', async () => {
			const cardRules = { name: ' Nines\n', powers: { 9: 'wild' }, maxDraws: 99, playTo: 50 } as unknown as GameConfig['cardRules'];
			await game.joinGame('eightsRules', 'type-1', 'Alice', { ...eights, cardRules });
			expect((await game.getLobbyState('eightsRules', 'type-2', noop)).cardRules).toEqual({ name: 'Nines', powers: { 9: 'wild' }, maxDraws: 5, playTo: 50 });
			await game.joinGame('fishRules', 'type-1', 'Alice', { ...eights, game: 'goFish', cardRules });
			expect((await game.getLobbyState('fishRules', 'type-2', noop)).cardRules).toBeUndefined();
		});

		it('says the party is full to a ninth player', async () => {
			for (let i = 1; i <= 8; i++) expect(await game.joinGame('eightsB', `type-${i}`, `P${i}`, eights)).toBe(true);
			expect(await game.joinGame('eightsB', 'type-9', 'P9')).toBe(false);
			expect(joinRefusedMessage('eightsB')).toBe('This party is full.');
		});

		it('comes back from a save mid-round', async () => {
			await open('eightsC');
			startGameAsHost('eightsC', 'type-1', everyone);
			playEightsMove('eightsC', 'type-1', 1, { type: 'draw' });
			const before = getEightsState('eightsC', 'type-1', everyone);
			await saveGames(redis);
			expect((await restoreGames(redis, () => noop)).partyCodes).toContain('eightsC');
			expect(getEightsState('eightsC', 'type-1', everyone)).toEqual(before);
		});

		it.each([['a prompt party', 'eightsD'], ['no party', 'eightsE'], ['a built-in name', 'constructor']])('has no Crazy Eights for %s', async (_label, code) => {
			if (code === 'eightsD') await game.joinGame(code, 'type-1', 'Alice');
			expect(getEightsState(code, 'type-1', everyone)).toBeNull();
			const refusal = code === 'eightsD' ? 'That isn\'t part of this game' : 'Game not found';
			expect(playEightsMove(code, 'type-1', 0, { type: 'draw' })).toBe(refusal);
			expect(nextEightsRound(code, 'type-1', 0)).toBe(refusal);
		});

		it('is dropped once idle, taking its turn timer with it', async () => {
			await open('eightsF');
			startGameAsHost('eightsF', 'type-1', everyone);
			const now = Date.now();
			const stopped = vi.spyOn(global, 'clearTimeout');
			sweepIdleGames(() => new Set(), now);
			expect(sweepIdleGames(() => new Set(), now + IDLE_GAME_TTL_MS)).toContain('eightsF');
			expect(stopped).toHaveBeenCalled();
			expect(getEightsState('eightsF', 'type-1', everyone)).toBeNull();
		});
	});

	describe('a Go Fish party', () => {
		const fish = { ...DEFAULT_GAME_CONFIG, game: 'goFish' } as GameConfig;
		const everyone = new Set(['type-1', 'type-2']);
		const open = async (code: string) => {
			await game.joinGame(code, 'type-1', 'Alice', fish);
			await game.joinGame(code, 'type-2', 'Bob', DEFAULT_GAME_CONFIG);
			expect((await game.getLobbyState(code, 'type-2', noop)).game).toBe('goFish');
		};

		it('starts, plays and refuses, with nothing for the other games\' screens', async () => {
			await open('fishA');
			expect(getFishState('fishA', 'type-1', everyone)).toBeNull();
			startGameAsHost('fishA', 'type-1', everyone);
			const state = getFishState('fishA', 'type-1', everyone)!;
			expect(state).toMatchObject({ turn: 0, isHost: true, hostName: 'Alice' });
			expect(getEightsState('fishA', 'type-1', everyone)).toBeNull();
			expect(playEightsMove('fishA', 'type-1', state.moveNum, { type: 'draw' })).toBe('That isn\'t part of this game');
			expect(await game.getPlayerRoundState('fishA', 'type-1', everyone)).toBeNull();
			expect(getPublicState('fishA', everyone)).toMatchObject({ game: 'goFish', round: null });

			const ask = { target: 1, rank: state.hand[0][1] };
			expect(askForFish('fishA', 'type-2', state.moveNum, ask)).toBe('It isn\'t your turn');
			expect(askForFish('fishA', 'type-1', state.moveNum, ask)).toBeNull();
			expect(getFishState('fishA', 'type-2', everyone)!.log).toMatchObject([{ asker: 0, ...ask }]);
		});

		it('says why a lone host can\'t start, and why a seventh player can\'t join', async () => {
			await game.joinGame('fishB', 'type-1', 'P1', fish);
			expect(startGameAsHost('fishB', 'type-1', everyone)).toBe(false);
			expect(startRefusedMessage('fishB', 'type-1', everyone)).toBe('Go Fish needs at least 2 players');
			for (let i = 2; i <= 6; i++) expect(await game.joinGame('fishB', `type-${i}`, `P${i}`)).toBe(true);
			expect(await game.joinGame('fishB', 'type-7', 'P7')).toBe(false);
			expect(joinRefusedMessage('fishB')).toBe('This party is full.');
		});

		it('comes back from a save mid-game', async () => {
			await open('fishC');
			startGameAsHost('fishC', 'type-1', everyone);
			const { moveNum, hand } = getFishState('fishC', 'type-1', everyone)!;
			askForFish('fishC', 'type-1', moveNum, { target: 1, rank: hand[0][1] });
			const before = getFishState('fishC', 'type-1', everyone);
			await saveGames(redis);
			expect((await restoreGames(redis, () => noop)).partyCodes).toContain('fishC');
			expect(getFishState('fishC', 'type-1', everyone)).toEqual(before);
		});

		it.each([['a prompt party', 'fishD'], ['no party', 'fishE'], ['a built-in name', 'constructor']])('has no Go Fish for %s', async (_label, code) => {
			if (code === 'fishD') await game.joinGame(code, 'type-1', 'Alice');
			expect(getFishState(code, 'type-1', everyone)).toBeNull();
			expect(askForFish(code, 'type-1', 0, { target: 1, rank: '7' })).toBe(code === 'fishD' ? 'That isn\'t part of this game' : 'Game not found');
		});
	});

	describe('a party playing another game', () => {
		const everyone = new Set(['type-1', 'type-2']);
		let other: OtherGame;

		// Restoring is the one way to put a ready-made party in place.
		beforeEach(async () => {
			other = new OtherGame('otherA', undefined, DEFAULT_GAME_CONFIG);
			other.addNewPlayer('Alice', 'type-1');
			other.addNewPlayer('Bob', 'type-2');
			vi.spyOn(Game, 'fromSnapshot').mockReturnValue(other as unknown as Game);
			await redis.set('game:otherA', JSON.stringify(other.toSnapshot()));
			await restoreGames(redis, () => noop);
		});

		it.each<[string, (cb: CallbackType) => Promise<void>]>([
			['playCard', cb => game.playCard('otherA', 1, 'type-1', cb)],
			['judgeSelectCard', cb => game.judgeSelectCard('otherA', 1, 'type-1', cb)],
			['judgeRankCards', cb => game.judgeRankCards('otherA', [1, 2, 3], 'type-1', cb)],
			['shuffleCards', cb => game.shuffleCards('otherA', 0, 1, 'type-1', cb)],
			['endRound', cb => game.endRound('otherA', 'type-1', cb)],
			['discardCard', cb => game.discardCard('otherA', 1, 'type-1', cb)],
			['rebootHand', cb => game.rebootHand('otherA', 'type-1', cb)],
			['endGameWithHaiku', cb => game.endGameWithHaiku('otherA', 'type-1', cb)],
		])('refuses %s instead of throwing', async (_action, act) => {
			const cb = vi.fn();
			await act(cb);
			expect(cb.mock.calls).toEqual([[false, 'That isn\'t part of this game']]);
		});

		it('has no prompt-game round for a player or a shared screen', async () => {
			startGameAsHost('otherA', 'type-1', everyone);
			expect(await game.getPlayerRoundState('otherA', 'type-1', everyone)).toBeNull();
			expect(getPublicState('otherA', everyone)).toMatchObject({ exists: true, players: ['Alice', 'Bob'], started: true, round: null });
		});

		it('shares the lobby, host, removal, presence, rematch and idle handling', async () => {
			expect(await game.getLobbyState('otherA', 'type-1', noop, undefined, everyone)).toMatchObject({ players: ['Alice', 'Bob'], isHost: true, started: false });
			expect(startGameAsHost('otherA', 'type-2', everyone)).toBe(false);
			expect(startGameAsHost('otherA', 'type-1', everyone)).toBe(true);
			checkGameForAdvancement('otherA', everyone);
			expect(other.checkPresence).toHaveBeenCalledWith(everyone);

			const cb = vi.fn();
			await game.restartGame('otherA', 'type-1', () => everyone, cb);
			expect(cb).toHaveBeenCalledWith(true, 'restarted');

			expect(removePlayer('otherA', 'type-1', 1, everyone)).toBeNull();
			expect(await game.getLobbyState('otherA', 'type-2', noop)).toMatchObject({ removed: true, players: [] });

			const now = Date.now();
			sweepIdleGames(() => new Set(), now);
			expect(sweepIdleGames(() => new Set(), now + IDLE_GAME_TTL_MS)).toContain('otherA');
			expect(partyExists('otherA')).toBe(false);
		});
	});
});
