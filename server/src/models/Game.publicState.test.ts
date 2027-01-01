import { describe, it, expect, beforeEach, vi } from 'vitest';
import Redis from 'ioredis';
import Game from './Game';
import { CallbackType, DEFAULT_GAME_CONFIG } from './types';
import { initializeCardService } from './Card';
import { ELIMINATION_VOTING, JUDGE_SELECTING, PLAYER_SELECTING, VIEWING_WINNER } from '@/constants';
import cards from '@/data/cards';

const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT) });
beforeEach(async () => {
	await initializeCardService(redis, cards);
});

type Rules = Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>;
const sessions = ['s1', 's2', 's3', 's4'];

const newGame = async (players = 4, rules: Rules = {}, start = true) => {
	const game = new Game('TV1', 60, vi.fn<CallbackType>(), {
		...DEFAULT_GAME_CONFIG,
		roundTimer: null,
		enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
	});
	await game.initialize();
	sessions.slice(0, players).forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
	if (start) game.start();
	return game;
};
const judgeSession = (game: Game) => sessions.find(s => game.players[s]?.pID === game.getLatestRound()?.roundJudge?.pID);
const playersOf = (game: Game) => sessions.filter(s => game.players[s] && s !== judgeSession(game));
const play = (game: Game, s: string) =>
	game.playCard(game.players[s].cards.slice(0, game.getLatestRound()!.QCard!.numAnswers || 1).map(c => c.id), s, vi.fn());

// Every card text in every hand must stay off the shared screen.
const expectNoHands = (game: Game, state: unknown) => {
	const sent = JSON.stringify(state);
	for (const player of Object.values(game.players)) {
		for (const card of player.cards) expect(sent).not.toContain(JSON.stringify(card.text));
	}
	expect(sent).not.toContain('"cards"');
};

describe('Game.getPublicRoundState', () => {
	it('shows nothing and creates no round before the host starts', async () => {
		const game = await newGame(4, {}, false);
		expect(game.getPublicRoundState()).toBeNull();
		expect(game.rounds).toHaveLength(0);
	});

	it('shows the prompt, judge and a count of answers while players pick, never their text', async () => {
		const game = await newGame();
		const state = game.getPublicRoundState()!;
		expect(state.roundState).toBe(PLAYER_SELECTING);
		expect(state.roundNum).toBe(1);
		expect(state.QCard?.text).toBeTruthy();
		expect(state.judgeName).toBe(game.getLatestRound()!.roundJudge!.name);
		expect(state.answersExpected).toBe(3);
		expect(state.answers).toEqual([]);
		expectNoHands(game, state);

		const [first] = playersOf(game);
		const played = game.getLatestRound()!.otherPlayerCards!.slice();
		play(game, first);
		const after = game.getPublicRoundState()!;
		expect(after.answers).toEqual([{ cardType: 'A', owner: { pID: 1 } }]);
		for (const card of game.getLatestRound()!.otherPlayerCards!.filter(c => !played.includes(c))) {
			expect(JSON.stringify(after)).not.toContain(JSON.stringify(card.text));
		}
		expectNoHands(game, after);
	});

	it('shows answers without who played them once judging starts', async () => {
		const game = await newGame();
		playersOf(game).forEach(s => play(game, s));
		const state = game.getPublicRoundState()!;
		expect(state.roundState).toBe(JUDGE_SELECTING);
		expect(state.answers.length).toBeGreaterThanOrEqual(3);
		for (const answer of state.answers) {
			expect(answer.text).toBeTruthy();
			expect(answer.owner?.name).toBeUndefined();
		}
		// Each owner is a stand-in: the lowest card ID in that answer, not a seat.
		const ids = state.answers.map(a => a.id);
		expect(state.answers.every(a => ids.includes(a.owner!.pID))).toBe(true);
		expect(state.winner).toBeFalsy();
		expectNoHands(game, state);
	});

	it('shows the winner, then moves on to the next round even if the screen asks first', async () => {
		const game = await newGame();
		playersOf(game).forEach(s => play(game, s));
		const pick = game.getLatestRound()!.otherPlayerCards![0];
		game.judgeSelectCard(judgeSession(game)!, pick.id, vi.fn());

		const won = game.getPublicRoundState()!;
		expect(won.roundState).toBe(VIEWING_WINNER);
		expect(won.timeLeft).toBe(0);
		expect(won.winner).toBe(pick.owner!.name);
		expect(won.winningCards?.map(c => c.id)).toContain(pick.id);
		expect(won.playerScores.find(p => p.name === won.winner)?.score).toBe(1);

		game.endRound(vi.fn());
		const next = game.getPublicRoundState()!;
		expect(next.roundNum).toBe(2);
		expect(next.roundState).toBe(PLAYER_SELECTING);
		expect(next.winner).toBeFalsy();
	});

	it('stops expecting an answer from a player who left, unless they answered first', async () => {
		const game = await newGame();
		const [first, , third] = playersOf(game);
		play(game, first);
		game.setPresenceProvider(() => new Set(sessions.filter(s => s !== first && s !== third)));
		expect(game.getPublicRoundState()!.answersExpected).toBe(2); // first answered, then left; third just left
	});

	it('starts no rounds for a screen left watching after every player has gone', async () => {
		const game = await newGame();
		game.endRound(vi.fn());
		game.setPresenceProvider(() => new Set());
		const rounds = game.rounds.length;
		for (let i = 0; i < 5; i++) expect(game.getPublicRoundState()!.roundNum).toBe(1);
		expect(game.rounds).toHaveLength(rounds);

		game.setPresenceProvider(() => new Set(['s2']));
		expect(game.getPublicRoundState()!.roundNum).toBe(2); // someone's back: play on
	});

	it('has no judge and waits on everyone in God is Dead', async () => {
		const game = await newGame(4, { godIsDead: true });
		const state = game.getPublicRoundState()!;
		expect(state.judgeName).toBeNull();
		expect(state.answersExpected).toBe(4);
		expect(state.enabledRules.godIsDead).toBe(true);
	});

	it('shows the vote in Survival of the Fittest without owners', async () => {
		const game = await newGame(4, { survivalOfTheFittest: true });
		sessions.forEach(s => play(game, s));
		const state = game.getPublicRoundState()!;
		expect(state.roundState).toBe(ELIMINATION_VOTING);
		expect(state.eliminatedCards).toEqual([]);
		expect(state.answers.every(a => a.owner?.name === undefined)).toBe(true);
	});

	it('goes back to nothing when a removal drops the party below three', async () => {
		const game = await newGame(3);
		game.removePlayer('s1', game.players.s3.pID);
		expect(game.getPublicRoundState()).toBeNull();
	});

	it('names the host for a rematch once the game is over', async () => {
		const game = await newGame(3);
		game.gameConfig.winningScore = 1;
		playersOf(game).forEach(s => play(game, s));
		const pick = game.getLatestRound()!.otherPlayerCards![0];
		game.judgeSelectCard(judgeSession(game)!, pick.id, vi.fn());
		const state = game.getPublicRoundState()!;
		expect(state.gameWinners).toEqual([pick.owner!.name]);
		expect(state.hostName).toBe('P1');
		// A finished game doesn't start another round on its own.
		expect(game.getPublicRoundState()!.roundNum).toBe(1);
	});

	it('picks up where it was after a restart', async () => {
		const game = await newGame();
		playersOf(game).forEach(s => play(game, s));
		const restored = Game.fromSnapshot(JSON.parse(JSON.stringify(game.toSnapshot())), vi.fn());
		const state = restored.getPublicRoundState()!;
		expect(state.roundState).toBe(JUDGE_SELECTING);
		expect(state.QCard?.id).toBe(game.getLatestRound()!.QCard!.id);
		expectNoHands(restored, state);
	});
});
