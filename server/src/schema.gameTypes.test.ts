import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Redis from 'ioredis';
import Game from '@/models/Game';
import Party from '@/models/Party';
import { CallbackType, DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import game, { checkGameForAdvancement, getPublicState, partyExists, removePlayer, restoreGames, saveGames, startGameAsHost, sweepIdleGames, IDLE_GAME_TTL_MS } from '@/schema';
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

	it.each([undefined, null, '', 'crazyEights', 'PROMPTS', 1, ['prompts'], { game: 'prompts' }, '__proto__'])('plays the original game when sent %j', sent => {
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
