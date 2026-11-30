import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import Game from './Game';
import { CallbackType, DEFAULT_GAME_CONFIG } from './types';
import { ELIMINATION_VOTING, JUDGE_SELECTING, PLAYER_SELECTING, VIEWING_WINNER } from '@/constants';
import { initializeCardService } from './Card';
import Redis from 'ioredis';
import cards from '@/data/cards';

// Initialize card service before tests
const redis = new Redis({
	host: process.env.REDIS_HOST || 'localhost',
	port: Number(process.env.REDIS_PORT || 6379)
});

beforeEach(async () => {
	await initializeCardService(redis, cards);
});

describe('Game - Round Timer and Timeout Handling', () => {
	let game: Game;
	let callbackMock: ReturnType<typeof vi.fn<CallbackType>>;
	const partyCode = 'TEST123';
	const roundLength = 1; // 1 second for fast tests

	beforeEach(async () => {
		vi.useFakeTimers();
		callbackMock = vi.fn<CallbackType>();
		game = new Game(partyCode, roundLength, callbackMock, DEFAULT_GAME_CONFIG);
		await game.initialize();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	describe('setRoundFinishedNotifier', () => {
		it('should update the round finished notifier callback', () => {
			const newCallback = vi.fn<CallbackType>();
			game.setRoundFinishedNotifier(newCallback);

			expect(game.roundFinishedNotifier).toBe(newCallback);
		});

		it('should use updated callback when timer expires', async () => {
			// Add players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			// Start a round by getting player round state (which internally calls getLatestRound)
			const round = game.getLatestRound();
			expect(round).toBeDefined();

			// Update the callback after round is created
			const updatedCallback = vi.fn<CallbackType>();
			game.setRoundFinishedNotifier(updatedCallback);

			// Find a non-judge player and submit their card
			const nonJudgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID !== round!.roundJudge?.pID
			);
			expect(nonJudgeSession).toBeDefined();

			const player = game.players[nonJudgeSession!];
			game.playCard(player.cards[0].id, nonJudgeSession!, vi.fn());

			// Fast-forward time to trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// The UPDATED callback should be called, not the original
			expect(updatedCallback).toHaveBeenCalledWith(true, 'Judge-selection time!');
			expect(callbackMock).not.toHaveBeenCalled();
		});
	});

	describe('Round timer with partial submissions', () => {
		it('should transition to JUDGE_SELECTING when timer expires with at least one card submitted', async () => {
			// Add 3 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			// Start a round
			const round = game.getLatestRound();
			expect(round).toBeDefined();
			const judge = round!.roundJudge;

			// Find a non-judge player and submit their card
			const nonJudgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID !== judge?.pID
			);
			expect(nonJudgeSession).toBeDefined();

			const submittingPlayer = game.players[nonJudgeSession!];
			game.playCard(submittingPlayer.cards[0].id, nonJudgeSession!, vi.fn());

			// Verify one card was submitted
			expect(round!.otherPlayerCards?.length).toBe(1);

			// Fast-forward time to trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Verify callback was called with success
			expect(callbackMock).toHaveBeenCalledWith(true, 'Judge-selection time!');

			// Verify round state transitioned to JUDGE_SELECTING
			expect(round!.roundState).toBe(JUDGE_SELECTING);
		});

		it('should transition to JUDGE_SELECTING when timer expires with multiple partial submissions', async () => {
			// Add 4 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');
			game.addNewPlayer('Player 4', 'session4');

			const round = game.getLatestRound();
			expect(round).toBeDefined();
			const judge = round!.roundJudge;

			// Find non-judge players and submit 2 out of 3 cards
			const nonJudgeSessions = Object.keys(game.players).filter(
				sessionID => game.players[sessionID].pID !== judge?.pID
			);
			expect(nonJudgeSessions.length).toBe(3);

			// Submit cards for only 2 players
			for (let i = 0; i < 2; i++) {
				const player = game.players[nonJudgeSessions[i]];
				game.playCard(player.cards[0].id, nonJudgeSessions[i], vi.fn());
			}

			// Verify 2 cards were submitted
			expect(round!.otherPlayerCards?.length).toBe(2);

			// Fast-forward time to trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Verify callback was called
			expect(callbackMock).toHaveBeenCalledWith(true, 'Judge-selection time!');

			// Verify round state transitioned to JUDGE_SELECTING
			expect(round!.roundState).toBe(JUDGE_SELECTING);
		});

		it('should end round when timer expires with zero submissions', async () => {
			// Add 3 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			const round = game.getLatestRound();
			expect(round).toBeDefined();

			// Don't submit any cards
			expect(round!.otherPlayerCards?.length).toBe(0);

			// Fast-forward time to trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Verify callback was called with skip message
			expect(callbackMock).toHaveBeenCalledWith(true, 'Skipping judge!');

			// Verify roundsIdle was incremented
			expect(game.roundsIdle).toBe(1);
		});

		it('should allow judge to select from partial submissions after timeout', async () => {
			// Add 3 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			const round = game.getLatestRound();
			expect(round).toBeDefined();
			const judge = round!.roundJudge;
			expect(judge).toBeDefined();

			// Find judge's session
			const judgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID === judge?.pID
			);
			expect(judgeSession).toBeDefined();

			// Find a non-judge player and submit their card
			const nonJudgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID !== judge?.pID
			);
			expect(nonJudgeSession).toBeDefined();

			const submittingPlayer = game.players[nonJudgeSession!];
			game.playCard(submittingPlayer.cards[0].id, nonJudgeSession!, vi.fn());

			const submittedCard = round!.otherPlayerCards?.[0];
			expect(submittedCard).toBeDefined();

			// Fast-forward time to trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Verify round is in JUDGE_SELECTING state
			expect(round!.roundState).toBe(JUDGE_SELECTING);

			// Judge should be able to select the submitted card
			const judgeCallback = vi.fn<CallbackType>();
			game.judgeSelectCard(judgeSession!, submittedCard!.id, judgeCallback);

			// Verify judge selection succeeded
			expect(judgeCallback).toHaveBeenCalledWith(true, expect.any(String));
		});
	});

	describe('Multiple clients connecting with different callbacks', () => {
		it('should use the most recently set callback', async () => {
			// Add players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			// Start round
			const round = game.getLatestRound();
			expect(round).toBeDefined();

			// Simulate multiple clients connecting (each sets a new callback)
			const callback1 = vi.fn<CallbackType>();
			const callback2 = vi.fn<CallbackType>();
			const callback3 = vi.fn<CallbackType>();

			game.setRoundFinishedNotifier(callback1);
			game.setRoundFinishedNotifier(callback2);
			game.setRoundFinishedNotifier(callback3); // Most recent

			// Submit one card
			const nonJudgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID !== round!.roundJudge?.pID
			);
			const player = game.players[nonJudgeSession!];
			game.playCard(player.cards[0].id, nonJudgeSession!, vi.fn());

			// Trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Only the most recent callback should be called
			expect(callback3).toHaveBeenCalledWith(true, 'Judge-selection time!');
			expect(callback2).not.toHaveBeenCalled();
			expect(callback1).not.toHaveBeenCalled();
		});
	});

	describe('Player state after timeout with partial submissions', () => {
		it('should show correct state for player who submitted before timeout', async () => {
			// Add 3 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			const round = game.getLatestRound();
			expect(round).toBeDefined();

			// Player 1 submits (not judge)
			const nonJudgeSession = Object.keys(game.players).find(
				sessionID => game.players[sessionID].pID !== round!.roundJudge?.pID
			);
			const player = game.players[nonJudgeSession!];
			game.playCard(player.cards[0].id, nonJudgeSession!, vi.fn());

			// Trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Get player's round state
			const playerState = game.getPlayerRoundState(nonJudgeSession!);

			// Player who submitted should be in waiting state with 0 time left
			expect(playerState?.timeLeft).toBe(0);
			expect(playerState?.roundState).toBe(JUDGE_SELECTING);
		});

		it('should show correct state for player who did not submit before timeout', async () => {
			// Add 3 players
			game.addNewPlayer('Player 1', 'session1');
			game.addNewPlayer('Player 2', 'session2');
			game.addNewPlayer('Player 3', 'session3');

			const round = game.getLatestRound();
			expect(round).toBeDefined();

			// Find two non-judge sessions
			const nonJudgeSessions = Object.keys(game.players).filter(
				sessionID => game.players[sessionID].pID !== round!.roundJudge?.pID
			);

			// Only first player submits
			const player1 = game.players[nonJudgeSessions[0]];
			game.playCard(player1.cards[0].id, nonJudgeSessions[0], vi.fn());

			// Second player does NOT submit
			const player2Session = nonJudgeSessions[1];

			// Trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Get player 2's round state
			const player2State = game.getPlayerRoundState(player2Session);

			// Player who didn't submit should now see JUDGE_SELECTING state
			// This allows them to see the round has progressed even though they didn't submit
			expect(player2State?.timeLeft).toBe(0);
			expect(player2State?.roundState).toBe(JUDGE_SELECTING);
		});
	});
});

describe('Game - exclusive winner-mode house rules', () => {
	const withRules = (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>) => ({
		...DEFAULT_GAME_CONFIG,
		enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
	});

	// Every player plays as many cards as the prompt asks for.
	const everyonePlays = (game: Game) => {
		const needed = game.getLatestRound().QCard?.numAnswers || 1;
		for (const sessionID of Object.keys(game.players)) {
			const ids = game.players[sessionID].cards.slice(0, needed).map((c: { id: number }) => c.id);
			game.playCard(needed > 1 ? ids : ids[0], sessionID, vi.fn());
		}
	};

	const startGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>) => {
		const game = new Game('RULES1', 60, vi.fn<CallbackType>(), withRules(rules));
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		game.getLatestRound();
		return game;
	};

	afterEach(() => vi.restoreAllMocks());

	it('finishes a round with God is Dead and Survival both requested (previously softlocked)', async () => {
		const game = await startGame({ godIsDead: true, survivalOfTheFittest: true });
		expect(game.gameConfig.enabledRules.survivalOfTheFittest).toBe(false);

		everyonePlays(game);
		const round = game.getLatestRound();
		expect(round.roundState).toBe(JUDGE_SELECTING);

		const results: boolean[] = [];
		const target = round.otherPlayerCards![0].id;
		for (const sessionID of ['s1', 's2', 's3']) {
			game.judgeSelectCard(sessionID, target, (ok) => results.push(ok));
		}
		expect(results).toEqual([true, true, true]);
		expect(game.getLatestRound().roundState).toBe(VIEWING_WINNER);
	});

	it('still runs elimination voting when Survival of the Fittest is the only winner mode', async () => {
		const game = await startGame({ survivalOfTheFittest: true });
		everyonePlays(game);
		const round = game.getLatestRound();
		expect(round.roundState).toBe(ELIMINATION_VOTING);

		const results: boolean[] = [];
		const target = round.otherPlayerCards![0].id;
		for (const sessionID of ['s1', 's2', 's3']) {
			game.judgeSelectCard(sessionID, target, (ok) => results.push(ok));
		}
		expect(results).toEqual([true, true, true]);
		expect(game.getLatestRound().eliminatedCards).toContain(target);
	});
});

describe('Game - Packing Heat', () => {
	const pick2 = { id: 99001, cardType: 'Q', text: '_ and _.', numAnswers: 2, expansion: 'Test' };

	const startGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>) => {
		const game = new Game('HEAT1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, packingHeat: true, ...rules },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		return game;
	};
	const handSizes = (game: Game) => Object.values(game.players).map((p: any) => p.cards.length);

	it('gives every non-judge player an extra card for a multi-choice prompt', async () => {
		const game = await startGame({});
		game.QCardDeck.unshift(pick2 as any);
		const before = handSizes(game);
		const round = game.getLatestRound()!;
		const judgePID = round.roundJudge?.pID;
		Object.values(game.players).forEach((p: any, i) => {
			expect(p.cards.length).toBe(before[i] + (p.pID === judgePID ? 0 : 1));
		});
	});

	it('gives every player the extra card when there is no judge (God is Dead)', async () => {
		const game = await startGame({ godIsDead: true });
		game.QCardDeck.unshift(pick2 as any);
		const before = handSizes(game);
		game.getLatestRound();
		expect(handSizes(game)).toEqual(before.map((n) => n + 1));
	});

	it('deals the extra card for the Happy Ending haiku (Pick 3)', async () => {
		const game = await startGame({ happyEnding: true });
		game.getLatestRound();
		const before = handSizes(game);
		const ok: boolean[] = [];
		game.endGameWithHaiku('s1', (success) => ok.push(success));
		expect(ok).toEqual([true]);
		const haikuRound = game.rounds[game.rounds.length - 1];
		const judgePID = haikuRound.roundJudge?.pID;
		Object.values(game.players).forEach((p: any, i) => {
			expect(p.cards.length).toBe(before[i] + (p.pID === judgePID ? 0 : 1));
		});
	});

	it('has no judge in the haiku round when the game is judge-less, so everyone draws and plays', async () => {
		const game = await startGame({ happyEnding: true, survivalOfTheFittest: true });
		game.getLatestRound();
		const before = handSizes(game);
		game.endGameWithHaiku('s1', vi.fn());
		const haikuRound = game.rounds[game.rounds.length - 1];
		expect(haikuRound.roundJudge).toBeNull();
		expect(handSizes(game)).toEqual(before.map((n) => n + 1));
		expect(Object.values(game.players).every((p: any) => p.roundState === PLAYER_SELECTING)).toBe(true);
	});

	it('deals the haiku extra card only once when the previous round already ended', async () => {
		const game = await startGame({ happyEnding: true });
		game.getLatestRound();
		game.endRound(vi.fn());
		// The next Q card is a Pick 2, so building a throwaway round would deal Packing Heat too.
		game.QCardDeck.unshift(pick2 as any);
		const before = handSizes(game);
		const roundsBefore = game.rounds.length;
		game.endGameWithHaiku('s1', vi.fn());
		expect(game.rounds.length).toBe(roundsBefore + 1);
		const judgePID = game.rounds[game.rounds.length - 1].roundJudge?.pID;
		Object.values(game.players).forEach((p: any, i) => {
			expect(p.cards.length).toBe(before[i] + (p.pID === judgePID ? 0 : 1));
		});
	});

	it('stops the previous round timer so it cannot end the haiku round', async () => {
		vi.useFakeTimers();
		try {
			const notifier = vi.fn<CallbackType>();
			const game = new Game('HEAT2', 60, notifier, {
				...DEFAULT_GAME_CONFIG,
				enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, happyEnding: true },
			});
			await game.initialize();
			game.addNewPlayer('Alice', 's1');
			game.addNewPlayer('Bob', 's2');
			game.addNewPlayer('Cath', 's3');
			game.getLatestRound();
			game.endGameWithHaiku('s1', vi.fn());
			notifier.mockClear();
			vi.advanceTimersByTime(61_000);
			const haikuRound = game.rounds[game.rounds.length - 1];
			expect(haikuRound.active).toBe(true);
			expect(haikuRound.roundState).toBe('players-selecting');
			expect(notifier).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it('deals nothing extra when Packing Heat is off', async () => {
		const game = await startGame({ packingHeat: false, happyEnding: true });
		game.getLatestRound();
		const before = handSizes(game);
		game.endGameWithHaiku('s1', vi.fn());
		expect(handSizes(game)).toEqual(before);
	});
});
