import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import Game from './Game';
import { CallbackType, DEFAULT_GAME_CONFIG } from './types';
import { ELIMINATION_VOTING, JUDGE_SELECTING, PLAYER_SELECTING, VIEWING_WINNER } from '@/constants';
import { initializeCardService } from './Card';
import Redis from 'ioredis';
import cards from '@/data/cards';

// Initialize card service before tests
const redis = new Redis({
	host: process.env.REDIS_HOST,
	port: Number(process.env.REDIS_PORT)
});

beforeEach(async () => {
	await initializeCardService(redis, cards);
});

// Prompts can be Pick 1, 2 or 3: play as many of the player's cards as the current prompt asks for.
const cardsForPrompt = (game: Game, player: { cards: { id: number }[] }) =>
	player.cards.slice(0, game.getLatestRound()?.QCard?.numAnswers || 1).map(card => card.id);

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
			game.playCard(cardsForPrompt(game, player), nonJudgeSession!, vi.fn());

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
			game.playCard(cardsForPrompt(game, submittingPlayer), nonJudgeSession!, vi.fn());

			// Verify one player's card(s) were submitted
			expect(round!.otherPlayerCards?.length).toBe(round!.QCard?.numAnswers || 1);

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
				game.playCard(cardsForPrompt(game, player), nonJudgeSessions[i], vi.fn());
			}

			// Verify 2 cards were submitted
			expect(round!.otherPlayerCards?.length).toBe(2 * (round!.QCard?.numAnswers || 1));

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
			game.playCard(cardsForPrompt(game, submittingPlayer), nonJudgeSession!, vi.fn());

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
			game.playCard(cardsForPrompt(game, player), nonJudgeSession!, vi.fn());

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
			game.playCard(cardsForPrompt(game, player), nonJudgeSession!, vi.fn());

			// Trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Get player's round state
			const playerState = game.getPlayerRoundState(nonJudgeSession!);

			// Judging has started, so the countdown is now the judge's, from the top
			expect(playerState?.timeLeft).toBe(roundLength);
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
			game.playCard(cardsForPrompt(game, player1), nonJudgeSessions[0], vi.fn());

			// Second player does NOT submit
			const player2Session = nonJudgeSessions[1];

			// Trigger timeout
			vi.advanceTimersByTime(roundLength * 1000);

			// Get player 2's round state
			const player2State = game.getPlayerRoundState(player2Session);

			// Player who didn't submit should now see JUDGE_SELECTING state
			// This allows them to see the round has progressed even though they didn't submit
			expect(player2State?.timeLeft).toBe(roundLength);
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
			// Start the haiku halfway through the round, then pass the old round's deadline.
			// The haiku has its own 60s timer, so only the old one could fire here.
			vi.advanceTimersByTime(30_000);
			game.endGameWithHaiku('s1', vi.fn());
			notifier.mockClear();
			vi.advanceTimersByTime(31_000);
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

describe('Game - ending the game', () => {
	const newGame = async (config: Partial<typeof DEFAULT_GAME_CONFIG> = {}, rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}) => {
		const game = new Game('END1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			...config,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		return game;
	};
	const sessionOf = (game: Game, pID: number) => Object.keys(game.players).find(s => game.players[s].pID === pID)!;

	// Everyone but the judge plays their first card(s); the judge picks the given player's card.
	const playRound = (game: Game, winnerPID: number) => {
		const round = game.getLatestRound()!;
		const judgePID = round.roundJudge?.pID;
		const picks = round.QCard?.numAnswers || 1;
		for (const [session, player] of Object.entries(game.players) as [string, any][]) {
			if (player.pID === judgePID) continue;
			game.playCard(player.cards.slice(0, picks).map((c: any) => c.id), session, vi.fn());
		}
		const winningCard = round.otherPlayerCards!.find(c => c.owner?.pID === winnerPID)!;
		game.judgeSelectCard(sessionOf(game, judgePID!), winningCard.id, vi.fn());
		return round;
	};
	const nextRound = (game: Game) => game.endRound(vi.fn());

	afterEach(() => {
		vi.useRealTimers();
	});

	it('keeps going until someone reaches the winning score', async () => {
		const game = await newGame({ winningScore: 2 });
		playRound(game, 1); // judge is Alice (pID 0)
		expect(game.getGameWinners()).toBeNull();
		expect(game.getPlayerRoundState('s1')?.gameWinners).toBeNull();
	});

	it('ends when a player reaches the winning score, and starts no new round', async () => {
		const game = await newGame({ winningScore: 2 });
		playRound(game, 1);
		nextRound(game);
		playRound(game, 2); // judge is Bob
		nextRound(game);
		playRound(game, 1); // judge is Cath; Bob reaches 2

		expect(game.getGameWinners()).toEqual(['Bob']);
		expect(game.getPlayerRoundState('s3')?.gameWinners).toEqual(['Bob']);

		const cb = vi.fn();
		game.endRound(cb);
		expect(cb).toHaveBeenCalledWith(false, 'The game is over');
		const roundsBefore = game.rounds.length;
		game.getLatestRound();
		expect(game.rounds.length).toBe(roundsBefore);
	});

	it('ends after the haiku round is decided, with ties sharing the win', async () => {
		const game = await newGame({}, { happyEnding: true });
		playRound(game, 1); // Bob 1
		nextRound(game);
		game.endGameWithHaiku('s1', vi.fn());
		const haiku = game.rounds[game.rounds.length - 1];
		expect(game.getGameWinners()).toBeNull();

		// Haiku judge is Bob (round index 1); Cath wins it and ties Bob at 1.
		expect(haiku.roundJudge?.pID).toBe(1);
		playRound(game, 2);
		expect(game.getGameWinners()).toEqual(['Bob', 'Cath']);
	});

	it('numbers the haiku round after the last round', async () => {
		const game = await newGame({}, { happyEnding: true });
		const first = game.getLatestRound()!;
		game.endGameWithHaiku('s1', vi.fn());
		expect(game.rounds[game.rounds.length - 1].roundNum).toBe((first.roundNum ?? 0) + 1);
	});

	it('ends the game when the haiku timer runs out with nothing played', async () => {
		vi.useFakeTimers();
		const game = await newGame({}, { happyEnding: true });
		game.getLatestRound();
		game.endGameWithHaiku('s1', vi.fn());
		vi.advanceTimersByTime(61_000);

		const haiku = game.rounds[game.rounds.length - 1];
		expect(haiku.roundState).toBe(VIEWING_WINNER);
		expect(game.getGameWinners()).toEqual(['Alice', 'Bob', 'Cath']);
		game.getLatestRound();
		expect(game.rounds[game.rounds.length - 1]).toBe(haiku);
	});

	it('refuses discards, hand reboots and a second ending once the game is over', async () => {
		const game = await newGame({ winningScore: 1 }, { neverHaveIEver: true, rebootingTheUniverse: true, happyEnding: true });
		playRound(game, 1);
		expect(game.getGameWinners()).toEqual(['Bob']);

		for (const attempt of [
			(cb: CallbackType) => game.rebootHand('s2', cb),
			(cb: CallbackType) => game.discardCard('s3', game.players.s3.cards[0].id, cb),
			(cb: CallbackType) => game.endGameWithHaiku('s3', cb),
		]) {
			const cb = vi.fn<CallbackType>();
			attempt(cb);
			expect(cb).toHaveBeenCalledWith(false, 'The game is over');
		}
		// Bob still has the winning point.
		expect(game.players.s2.score).toBe(1);
	});
});

describe('Game - round timer setting', () => {
	const newGame = async (roundTimer: number | null | undefined) => {
		const notifier = vi.fn<CallbackType>();
		const game = new Game('TIME1', 60, notifier, { ...DEFAULT_GAME_CONFIG, roundTimer });
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		return { game, notifier };
	};

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('never times out a round when the party chose No Timer', async () => {
		const { game, notifier } = await newGame(null);
		const round = game.getLatestRound()!;
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(round.roundState).toBe('players-selecting');
		expect(notifier).not.toHaveBeenCalled();
		expect(game.getPlayerRoundState('s2')?.timeLeft).toBe(0);
	});

	it('uses the chosen length when one is set', async () => {
		const { game, notifier } = await newGame(30);
		game.getLatestRound();
		vi.advanceTimersByTime(29_000);
		expect(notifier).not.toHaveBeenCalled();
		vi.advanceTimersByTime(2_000);
		expect(notifier).toHaveBeenCalled();
	});

	it('falls back to the server default when no timer setting was sent', async () => {
		const { game } = await newGame(undefined);
		expect(game.roundLength).toBe(60);
	});
});

describe('Game - refilling hands', () => {
	it('refills to the hand size, so a Packing Heat extra card is used up instead of kept', async () => {
		const pick2 = { id: 99002, cardType: 'Q', text: '_ and _.', numAnswers: 2, expansion: 'Test' };
		const game = new Game('FILL1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, packingHeat: true },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		game.QCardDeck.unshift(pick2 as any);
		game.getLatestRound(); // Alice judges; Bob and Cath get an 11th card
		const bob = game.players.s2;
		expect(bob.cards).toHaveLength(11);

		game.playCard(bob.cards.slice(0, 2).map((c: any) => c.id), 's2', vi.fn());
		expect(bob.cards).toHaveLength(10);
	});
});

describe('Game - Survival of the Fittest when the round stops early', () => {
	const newGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}) => {
		const game = new Game('SURV1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, survivalOfTheFittest: true, ...rules },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		return game;
	};
	const play = (game: Game, session: string) => {
		const picks = game.getLatestRound()!.QCard?.numAnswers || 1;
		game.playCard(game.players[session].cards.slice(0, picks).map((c: any) => c.id), session, vi.fn());
	};

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('gives the round to the only player who played when time runs out', async () => {
		const game = await newGame();
		const round = game.getLatestRound()!;
		play(game, 's2');
		vi.advanceTimersByTime(61_000);
		expect(round.roundState).toBe(VIEWING_WINNER);
		expect(round.winner).toBe('Bob');
		expect(game.players.s2.score).toBe(1);
	});

	it('starts elimination voting from round 1 when two players played', async () => {
		const game = await newGame();
		const round = game.getLatestRound()!;
		play(game, 's1');
		play(game, 's2');
		vi.advanceTimersByTime(61_000);
		expect(round.roundState).toBe(ELIMINATION_VOTING);
		expect(round).toMatchObject({ eliminationRound: 1, eliminatedCards: [], eliminationVotes: {} });
	});

	it('sets up elimination voting for a timed-out haiku round too', async () => {
		const game = await newGame({ happyEnding: true });
		game.getLatestRound();
		game.endGameWithHaiku('s1', vi.fn());
		play(game, 's1');
		play(game, 's2');
		vi.advanceTimersByTime(61_000);
		const haiku = game.rounds[game.rounds.length - 1];
		expect(haiku.roundState).toBe(ELIMINATION_VOTING);
		expect(haiku.eliminationRound).toBe(1);
	});

	it('goes to elimination voting, not judge selection, when the rest have disconnected', async () => {
		const game = await newGame();
		const round = game.getLatestRound()!;
		play(game, 's1');
		play(game, 's2');
		game.checkAndAdvanceIfAllConnectedPlayersSubmitted(new Set(['s1', 's2']));
		expect(round.roundState).toBe(ELIMINATION_VOTING);
	});
});

describe('Game - untimed rounds with a disconnected player', () => {
	it('starts judging once everyone still connected has played', async () => {
		const notifier = vi.fn<CallbackType>();
		const game = new Game('NOTIME1', 60, notifier, { ...DEFAULT_GAME_CONFIG, roundTimer: null });
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		const round = game.getLatestRound()!; // Alice judges

		// Cath leaves before playing: nobody has played yet, so her disconnect changes nothing.
		game.checkAndAdvanceIfAllConnectedPlayersSubmitted(new Set(['s1', 's2']));
		expect(round.roundState).toBe('players-selecting');

		// Bob plays; the check that now runs after every play moves the round on without Cath.
		game.playCard(cardsForPrompt(game, game.players.s2), 's2', vi.fn());
		expect(round.roundState).toBe('players-selecting');
		game.checkAndAdvanceIfAllConnectedPlayersSubmitted(new Set(['s1', 's2']));
		expect(round.roundState).toBe(JUDGE_SELECTING);
		expect(notifier).toHaveBeenCalled();
	});
});

describe('Game - play again', () => {
	// winningScore 1: the first round decides the game.
	const finishedGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}, extraPlayers: string[] = []) => {
		const game = new Game('AGAIN1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			winningScore: 1,
			handSize: 7,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		extraPlayers.forEach((name, i) => game.addNewPlayer(name, `s${i + 4}`));
		playFirstRound(game, 1);
		return game;
	};
	const playFirstRound = (game: Game, winnerPID: number) => {
		const round = game.getLatestRound()!;
		const judgePID = round.roundJudge!.pID;
		const picks = round.QCard?.numAnswers || 1;
		for (const [session, player] of Object.entries(game.players) as [string, any][]) {
			if (player.pID === judgePID) continue;
			game.playCard(player.cards.slice(0, picks).map((c: any) => c.id), session, vi.fn());
		}
		const judgeSession = Object.keys(game.players).find(s => game.players[s].pID === judgePID)!;
		game.judgeSelectCard(judgeSession, round.otherPlayerCards!.find(c => c.owner?.pID === winnerPID)!.id, vi.fn());
	};
	const restart = async (game: Game, sessionID: string, connected?: Set<string>) => {
		const cb = vi.fn<CallbackType>();
		await game.restartGame(sessionID, cb, connected && (() => connected));
		return cb;
	};

	it('starts a new game with the same players and house rules, scores cleared and hands refilled', async () => {
		const game = await finishedGame({ happyEnding: true });
		const config = game.gameConfig;
		expect(game.getGameWinners()).toEqual(['Bob']);

		const cb = await restart(game, 's1');

		expect(cb).toHaveBeenCalledWith(true, 'New game started');
		expect(game.getGameWinners()).toBeNull();
		expect(game.gameConfig).toBe(config);
		expect(Object.values(game.players).map((p: any) => [p.name, p.score, p.cards.length]))
			.toEqual([['Alice', 0, 7], ['Bob', 0, 7], ['Cath', 0, 7]]);
		const state = game.getPlayerRoundState('s2')!;
		expect(state.roundNum).toBe(1);
		expect(state.gameNum).toBe(2);
		expect(state.roundState).not.toBe(VIEWING_WINNER);
		expect(state.playerScores!.every(p => p.score === 0)).toBe(true);
	});

	it('deals fresh hands that the deck no longer holds', async () => {
		const game = await finishedGame();
		await restart(game, 's1');
		const inHands = new Set(Object.values(game.players).flatMap((p: any) => p.cards.map((c: any) => c.id)));
		expect(inHands.size).toBe(21);
		expect(game.ACardDeck.some(c => inHands.has(c.id))).toBe(false);
	});

	it('starts the next game one judge seat later', async () => {
		const game = await finishedGame(); // game 1, round 1 was judged by Alice (pID 0)
		await restart(game, 's1');
		expect(game.getLatestRound()!.roundJudge!.pID).toBe(1);
	});

	it('lets only the host start it', async () => {
		const game = await finishedGame();
		expect(game.getPlayerRoundState('s1')).toMatchObject({ isHost: true, hostName: 'Alice' });
		expect(game.getPlayerRoundState('s2')).toMatchObject({ isHost: false, hostName: 'Alice' });

		const cb = await restart(game, 's2');

		expect(cb).toHaveBeenCalledWith(false, 'Only the host can start a new game');
		expect(game.getGameWinners()).toEqual(['Bob']);
	});

	it('hands hosting to the earliest player still connected when the host has left', async () => {
		const game = await finishedGame({}, ['Dan']);
		const connected = new Set(['s2', 's3', 's4']);
		expect(game.getPlayerRoundState('s2', connected)).toMatchObject({ isHost: true, hostName: 'Bob' });

		expect(await restart(game, 's1', connected)).toHaveBeenCalledWith(false, 'Only the host can start a new game');
		expect(await restart(game, 's2', connected)).toHaveBeenCalledWith(true, 'New game started');
	});

	it('drops players who have left and renumbers the seats, so nobody absent is made judge', async () => {
		// Seats: Alice 0, Bob 1, Cath 2, Dan 3. Bob leaves; game 2 would have opened with seat 1 judging.
		const game = await finishedGame({}, ['Dan']);
		const cb = await restart(game, 's1', new Set(['s1', 's3', 's4']));

		expect(cb).toHaveBeenCalledWith(true, 'New game started');
		expect(Object.values(game.players).map((p: any) => [p.name, p.pID])).toEqual([['Alice', 0], ['Cath', 1], ['Dan', 2]]);
		expect(game.getPlayer('s2')).toBeNull();
		expect(game.getLatestRound()!.roundJudge!.name).toBe('Cath');
	});

	it('builds the roster from who is here once the decks have loaded', async () => {
		// Dan joins after the game ends; the first look at the room happens before his socket is in it.
		const game = await finishedGame();
		game.addNewPlayer('Dan', 's4');
		const snapshots = [new Set(['s1', 's2', 's3']), new Set(['s1', 's2', 's3', 's4'])];
		const cb = vi.fn<CallbackType>();
		await game.restartGame('s1', cb, () => snapshots.shift() ?? new Set());

		expect(cb).toHaveBeenCalledWith(true, 'New game started');
		expect(Object.values(game.players).map((p: any) => p.name)).toEqual(['Alice', 'Bob', 'Cath', 'Dan']);
	});

	it('stops if players leave while the decks load and too few are left', async () => {
		const game = await finishedGame();
		const snapshots = [new Set(['s1', 's2', 's3']), new Set(['s1', 's2'])];
		const cb = vi.fn<CallbackType>();
		await game.restartGame('s1', cb, () => snapshots.shift() ?? new Set());

		expect(cb).toHaveBeenCalledWith(false, 'A new game needs at least 3 players');
		expect(game.gameNum).toBe(1);
		expect(game.getGameWinners()).toEqual(['Bob']);
	});

	it('needs at least 3 players still here', async () => {
		const game = await finishedGame();
		expect(await restart(game, 's1', new Set(['s1', 's3']))).toHaveBeenCalledWith(false, 'A new game needs at least 3 players');
		expect(game.getGameWinners()).toEqual(['Bob']);
		expect(Object.keys(game.players)).toHaveLength(3);
	});

	it('lets a dropped player join back in on the next seat', async () => {
		const game = await finishedGame({}, ['Dan']);
		await restart(game, 's1', new Set(['s1', 's3', 's4']));
		game.addNewPlayer('Bob', 's2');
		expect(game.getPlayer('s2')).toMatchObject({ pID: 3, score: 0 });
	});

	it('refuses while the game is still going', async () => {
		const game = new Game('AGAIN2', 60, vi.fn<CallbackType>(), DEFAULT_GAME_CONFIG);
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		game.getLatestRound();

		expect(await restart(game, 's1')).toHaveBeenCalledWith(false, 'The game is still going');
		expect(game.rounds).toHaveLength(1);
	});

	it('refuses someone who is not in the game', async () => {
		const game = await finishedGame();
		expect(await restart(game, 'stranger')).toHaveBeenCalledWith(false, 'Player not found');
	});

	it('restarts only once when the host double-taps', async () => {
		const game = await finishedGame();
		const [first, second] = await Promise.all([restart(game, 's1'), restart(game, 's1')]);

		expect(first).toHaveBeenCalledWith(true, 'New game started');
		expect(second).toHaveBeenCalledWith(false, 'A new game has already started');
		expect(game.gameNum).toBe(2);
		// The losing request must not swap in decks that still hold the cards just dealt.
		const inHands = new Set(Object.values(game.players).flatMap((p: any) => p.cards.map((c: any) => c.id)));
		expect(game.ACardDeck.some(c => inHands.has(c.id))).toBe(false);
	});

	it('plays the new game through to its own winner', async () => {
		const game = await finishedGame();
		await restart(game, 's1');
		playFirstRound(game, 2); // judge is Bob this time
		expect(game.getGameWinners()).toEqual(['Cath']);
		expect(game.getPlayerRoundState('s1')!.playerScores!.find(p => p.name === 'Bob')!.score).toBe(0);
	});

	it('prints the host name as given, without interpreting it', async () => {
		const game = new Game('AGAIN3', 60, vi.fn<CallbackType>(), DEFAULT_GAME_CONFIG);
		await game.initialize();
		game.addNewPlayer('<img src=x onerror=alert(1)>', 's1');
		expect(game.getPlayerRoundState('s1')!.hostName).toBe('<img src=x onerror=alert(1)>');
	});
});

describe('Game - card packs', () => {
	const withPacks = async (packs?: string[]) => {
		const game = new Game('PACKS1', 60, vi.fn<CallbackType>(), { ...DEFAULT_GAME_CONFIG, packs });
		await game.initialize();
		return game;
	};
	const ofPacks = (packs: string[], type: 'A' | 'Q') => cards.filter(c => packs.includes(c.expansion) && c.cardType === type);

	it('deals only Base by default, Pick 2 and Pick 3 prompts included', async () => {
		const game = await withPacks();
		expect(game.QCardDeck).toHaveLength(ofPacks(['Base'], 'Q').length);
		expect(game.ACardDeck).toHaveLength(ofPacks(['Base'], 'A').length);
		expect(game.QCardDeck.some(c => c.numAnswers > 1)).toBe(true);
	});

	it('combines Base with the chosen packs, with no card twice', async () => {
		const game = await withPacks(['CAHxmas', 'NSFH']);
		const packs = ['Base', 'CAHxmas', 'NSFH'];
		const answerIds = game.ACardDeck.map(c => c.id);
		expect(new Set(answerIds).size).toBe(answerIds.length);
		expect(answerIds.sort()).toEqual(ofPacks(packs, 'A').map(c => c.id).sort());
		expect(game.QCardDeck.map(c => c.id).sort()).toEqual(ofPacks(packs, 'Q').map(c => c.id).sort());
	});

	it('ignores pack names it does not know', async () => {
		const game = await withPacks(['NoSuchPack', 'Base:A']);
		expect(game.gameConfig.packs).toEqual(['Base']);
		expect(game.ACardDeck).toHaveLength(ofPacks(['Base'], 'A').length);
	});

	it('keeps the same packs for a rematch', async () => {
		const game = new Game('PACKS2', 60, vi.fn<CallbackType>(), { ...DEFAULT_GAME_CONFIG, winningScore: 1, packs: ['CAHe3'] });
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		const round = game.getLatestRound()!;
		for (const [session, player] of Object.entries(game.players) as [string, any][]) {
			if (player.pID !== round.roundJudge!.pID) game.playCard(cardsForPrompt(game, player), session, vi.fn());
		}
		const judgeSession = Object.keys(game.players).find(s => game.players[s].pID === round.roundJudge!.pID)!;
		game.judgeSelectCard(judgeSession, round.otherPlayerCards![0].id, vi.fn());
		expect(game.getGameWinners()).not.toBeNull();

		await game.restartGame('s1', vi.fn<CallbackType>());

		const dealt = [...game.ACardDeck, ...Object.values(game.players).flatMap((p: any) => p.cards)];
		expect(dealt.map(c => c.id).sort()).toEqual(ofPacks(['Base', 'CAHe3'], 'A').map(c => c.id).sort());
	});
});

describe('Game - judge-less votes on Pick 2 prompts', () => {
	const pick2Round = async (rule: 'godIsDead' | 'survivalOfTheFittest') => {
		const game = new Game('VOTE2', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, [rule]: true },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		const round = game.getLatestRound()!;
		round.QCard = { id: 9001, cardType: 'Q', text: '_ and _.', numAnswers: 2, expansion: 'Base' } as any;
		for (const session of ['s1', 's2', 's3']) {
			game.playCard(game.players[session].cards.slice(0, 2).map((c: any) => c.id), session, vi.fn());
		}
		// Each player's two played cards, by name.
		const answer = (name: string) => round.otherPlayerCards!.filter(c => c.owner?.name === name).map(c => c.id);
		return { game, round, answer };
	};

	afterEach(() => vi.useRealTimers());

	it('God is Dead counts votes for any card of an answer toward that answer', async () => {
		// Five players on a Pick 3 prompt. Bob's three cards get one vote each (3 for his answer);
		// one of Cath's cards gets two. Counting per card would hand Cath the round.
		const game = new Game('VOTE3', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, godIsDead: true },
		});
		await game.initialize();
		const names = ['Alice', 'Bob', 'Cath', 'Dan', 'Eve'];
		names.forEach((name, i) => game.addNewPlayer(name, `s${i + 1}`));
		const round = game.getLatestRound()!;
		round.QCard = { id: 9003, cardType: 'Q', text: '_, _ and _.', numAnswers: 3, expansion: 'Base' } as any;
		names.forEach((_, i) => game.playCard(game.players[`s${i + 1}`].cards.slice(0, 3).map((c: any) => c.id), `s${i + 1}`, vi.fn()));
		const answer = (name: string) => round.otherPlayerCards!.filter(c => c.owner?.name === name).map(c => c.id);
		expect(round.roundState).toBe(JUDGE_SELECTING);

		game.judgeSelectCard('s1', answer('Bob')[0], vi.fn());
		game.judgeSelectCard('s3', answer('Bob')[1], vi.fn());
		game.judgeSelectCard('s4', answer('Bob')[2], vi.fn());
		game.judgeSelectCard('s2', answer('Cath')[0], vi.fn());
		game.judgeSelectCard('s5', answer('Cath')[0], vi.fn());

		expect(round.roundState).toBe(VIEWING_WINNER);
		expect(round.winner).toBe('Bob');
		expect(round.winningCards!.map(c => c.id)).toEqual(answer('Bob'));
		expect(game.players.s2.score).toBe(1);
	});

	it('Survival of the Fittest knocks out a whole answer and ends when one answer is left', async () => {
		vi.useFakeTimers();
		const { game, round, answer } = await pick2Round('survivalOfTheFittest');
		expect(round.roundState).toBe(ELIMINATION_VOTING);

		for (const session of ['s1', 's2', 's3']) game.judgeSelectCard(session, answer('Alice')[1], vi.fn());
		expect(round.eliminatedCards!.sort()).toEqual(answer('Alice').sort());
		expect(round.roundState).toBe(ELIMINATION_VOTING);
		expect(round.eliminationRound).toBe(2);

		const cb = vi.fn();
		for (const session of ['s1', 's2', 's3']) game.judgeSelectCard(session, answer('Bob')[0], cb);
		expect(round.roundState).toBe(VIEWING_WINNER);
		expect(round.winner).toBe('Cath');
		expect(round.winningCards!.map(c => c.id)).toEqual(answer('Cath'));
		expect(cb).toHaveBeenLastCalledWith(true, 'Cath won! Last answer standing!');
	});

	it('Survival of the Fittest still ends on the last card in a Pick 1 round', async () => {
		vi.useFakeTimers();
		const game = new Game('VOTE1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, survivalOfTheFittest: true },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('Cath', 's3');
		const round = game.getLatestRound()!;
		round.QCard = { id: 9002, cardType: 'Q', text: 'Why _?', numAnswers: 1, expansion: 'Base' } as any;
		for (const session of ['s1', 's2', 's3']) game.playCard(game.players[session].cards[0].id, session, vi.fn());
		const cardOf = (name: string) => round.otherPlayerCards!.find(c => c.owner?.name === name)!.id;

		for (const session of ['s1', 's2', 's3']) game.judgeSelectCard(session, cardOf('Cath'), vi.fn());
		for (const session of ['s1', 's2', 's3']) game.judgeSelectCard(session, cardOf('Alice'), vi.fn());

		expect(round.roundState).toBe(VIEWING_WINNER);
		expect(round.winner).toBe('Bob');
	});
});

describe('Game - players, voters and judges who have left', () => {
	const sessions = ['s1', 's2', 's3', 's4'];
	let present: Set<string>;
	let notifier: ReturnType<typeof vi.fn<CallbackType>>;

	// Four players, everyone present, untimed unless a round length is given.
	const makeGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}, roundTimer: number | null = null) => {
		notifier = vi.fn<CallbackType>();
		const game = new Game('LEFT1', 60, notifier, {
			...DEFAULT_GAME_CONFIG,
			roundTimer,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		present = new Set(sessions);
		game.setPresenceProvider(() => present);
		return game;
	};
	const judgeOf = (game: Game) => sessions.find(s => game.players[s].pID === game.getLatestRound()!.roundJudge?.pID)!;
	const playAll = (game: Game, except?: string) => {
		for (const s of sessions) if (s !== except) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
	};
	// checkPresence runs from a microtask once a round reaches judging.
	const flush = () => new Promise<void>(resolve => queueMicrotask(resolve));
	const score = (game: Game) => sessions.map(s => game.players[s].score).reduce((a, b) => a + b, 0);

	describe('Card Czar', () => {
		it('skips the round once the judge has gone, with nobody scoring', async () => {
			const game = await makeGame();
			const judge = judgeOf(game);
			playAll(game, judge);
			await flush();
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);

			present.delete(judge);
			game.checkPresence();

			expect(game.rounds[0].active).toBe(false);
			expect(score(game)).toBe(0);
			expect(notifier).toHaveBeenCalledWith(true, 'Judge left - round skipped');
			const next = game.getLatestRound()!;
			expect(next.roundNum).toBe(2);
			expect(judgeOf(game)).not.toBe(judge);
			expect(next.notice).toBe(`${game.players[judge].name} left, so this round was skipped.`);
		});

		it('waits for a judge who is still here, and lets them pick', async () => {
			const game = await makeGame();
			const judge = judgeOf(game);
			playAll(game, judge);
			await flush();
			game.checkPresence();
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);

			const cb = vi.fn();
			game.judgeSelectCard(judge, game.getLatestRound()!.otherPlayerCards![0].id, cb);
			expect(cb).toHaveBeenCalledWith(true, expect.stringContaining('won this round'));
			expect(score(game)).toBe(1);
		});

		it('skips as soon as judging starts when the judge left earlier in the round', async () => {
			const game = await makeGame();
			const judge = judgeOf(game);
			present.delete(judge);
			playAll(game, judge);
			await flush();
			expect(game.rounds[0].active).toBe(false);
			expect(game.getLatestRound()!.notice).toContain('left, so this round was skipped.');
		});

		it('skips a new round straight away when its judge has already gone, before anyone plays', async () => {
			const game = await makeGame();
			const firstJudge = judgeOf(game);
			// Round 1 is played and decided normally; the round 2 judge leaves before it starts.
			playAll(game, firstJudge);
			await flush();
			game.judgeSelectCard(firstJudge, game.getLatestRound()!.otherPlayerCards![0].id, vi.fn());
			const nextJudge = sessions.find(s => game.players[s].pID === (game.players[firstJudge].pID + 1) % sessions.length)!;
			present.delete(nextJudge);
			game.endRound(vi.fn());

			const round2 = game.getLatestRound()!;
			await flush();
			expect(round2.active).toBe(false);
			expect(round2.otherPlayerCards).toEqual([]);
			const round3 = game.getLatestRound()!;
			expect(round3.roundNum).toBe(3);
			expect(judgeOf(game)).not.toBe(nextJudge);
			expect(round3.notice).toBe(`${game.players[nextJudge].name} left, so this round was skipped.`);
		});

		it('skips while cards are being played once the judge has gone', async () => {
			const game = await makeGame();
			const judge = judgeOf(game);
			const [first] = sessions.filter(s => s !== judge);
			game.playCard(cardsForPrompt(game, game.players[first]), first, vi.fn());
			present.delete(judge);
			game.checkPresence(); // e.g. the judge's grace period ended
			expect(game.rounds[0].active).toBe(false);
			expect(score(game)).toBe(0);
		});

		it('skips when the round timer starts judging without the judge', async () => {
			vi.useFakeTimers();
			try {
				const game = await makeGame({}, 10);
				const judge = judgeOf(game);
				const [first] = sessions.filter(s => s !== judge);
				game.playCard(cardsForPrompt(game, game.players[first]), first, vi.fn());
				present.delete(judge);
				vi.advanceTimersByTime(10_000);
				await flush();
				expect(game.rounds[0].active).toBe(false);
				expect(score(game)).toBe(0);
			} finally {
				vi.useRealTimers();
			}
		});

		it('ends the game when the judge leaves the Happy Ending haiku, instead of resuming play', async () => {
			const game = await makeGame({ happyEnding: true });
			await flush();
			const ended = vi.fn();
			game.endGameWithHaiku(sessions[0], ended);
			expect(ended).toHaveBeenCalledWith(true, expect.any(String));
			const haiku = game.rounds.slice(-1)[0];
			const judge = sessions.find(s => game.players[s].pID === haiku.roundJudge?.pID)!;
			const roundsBefore = game.rounds.length;
			const decksBefore = game.QCardDeck.length;

			present.delete(judge);
			game.checkPresence();

			expect(haiku.roundState).toBe(VIEWING_WINNER);
			expect(game.rounds).toHaveLength(roundsBefore);
			expect(game.QCardDeck).toHaveLength(decksBefore); // the haiku prompt didn't go back in the deck
			expect(game.active).toBe(false);
			expect(notifier).toHaveBeenCalledWith(true, 'Judge left - game over');
		});

		it('shows the notice on the next round only', async () => {
			const game = await makeGame();
			const judge = judgeOf(game);
			playAll(game, judge);
			present.delete(judge);
			await flush();
			const anyone = sessions.find(s => s !== judge)!;
			expect(game.getPlayerRoundState(anyone)!.notice).toContain('left, so this round was skipped.');

			present.add(judge);
			game.endRound(vi.fn());
			expect(game.getPlayerRoundState(anyone)!.notice).toBeUndefined();
		});

		it('does nothing without a presence provider', async () => {
			const game = new Game('LEFT2', 60, vi.fn<CallbackType>(), { ...DEFAULT_GAME_CONFIG, roundTimer: null });
			await game.initialize();
			sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
			const judge = sessions.find(s => game.players[s].pID === game.getLatestRound()!.roundJudge?.pID)!;
			for (const s of sessions) if (s !== judge) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
			await flush();
			game.checkPresence();
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
		});
	});

	describe('God is Dead', () => {
		// Each voter picks a card that isn't their own.
		const voteFor = (game: Game, voter: string) =>
			game.getLatestRound()!.otherPlayerCards!.find(c => c.owner?.pID !== game.players[voter].pID)!.id;

		it('resolves once everyone still here has voted, without the voter who left', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			await flush();
			present.delete('s4');
			const results: string[] = [];
			for (const s of ['s1', 's2', 's3']) game.judgeSelectCard(s, voteFor(game, s), (_ok, msg) => results.push(msg));
			expect(results[1]).toBe('Vote recorded. 2/3 players have voted.');
			expect(results[2]).toMatch(/won with \d+ votes?!/);
			expect(game.getLatestRound()!.roundState).toBe(VIEWING_WINNER);
		});

		it('resolves when the last missing voter leaves after everyone else voted', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			await flush();
			for (const s of ['s1', 's2', 's3']) game.judgeSelectCard(s, voteFor(game, s), vi.fn());
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);

			present.delete('s4');
			game.checkPresence();
			expect(game.getLatestRound()!.roundState).toBe(VIEWING_WINNER);
			expect(notifier).toHaveBeenCalledWith(true, expect.stringMatching(/won with/));
			expect(score(game)).toBe(1);
		});

		it('keeps a vote cast by someone who later left', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			await flush();
			game.judgeSelectCard('s4', voteFor(game, 's4'), vi.fn());
			present.delete('s4');
			for (const s of ['s1', 's2', 's3']) game.judgeSelectCard(s, voteFor(game, s), vi.fn());
			expect(Object.keys(game.rounds[0].votes!)).toHaveLength(4);
			expect(game.getLatestRound()!.roundState).toBe(VIEWING_WINNER);
		});

		it('waits when nobody has voted yet, even if everyone has gone', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			await flush();
			present.clear();
			game.checkPresence();
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
		});
	});

	describe('Survival of the Fittest', () => {
		it('runs elimination votes without the voter who left', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			playAll(game);
			await flush();
			expect(game.getLatestRound()!.roundState).toBe(ELIMINATION_VOTING);
			present.delete('s4');
			const remaining = () => game.getLatestRound()!.otherPlayerCards!.filter(c => !game.getLatestRound()!.eliminatedCards!.includes(c.id));
			const results: string[] = [];
			for (const s of ['s1', 's2', 's3']) game.judgeSelectCard(s, remaining()[0].id, (_ok, msg) => results.push(msg));
			expect(results[2]).toMatch(/Answer eliminated|Last answer standing/);
			expect(game.getLatestRound()!.eliminationRound).toBeGreaterThanOrEqual(2);
		});
	});
});

describe('Game - judging timer', () => {
	const sessions = ['s1', 's2', 's3', 's4'];
	const ROUND = 10; // seconds
	let notifier: ReturnType<typeof vi.fn<CallbackType>>;

	const makeGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}, roundTimer: number | null = ROUND) => {
		notifier = vi.fn<CallbackType>();
		const game = new Game('JUDGE1', 60, notifier, {
			...DEFAULT_GAME_CONFIG,
			roundTimer,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		return game;
	};
	const judgeOf = (game: Game) => sessions.find(s => game.players[s].pID === game.getLatestRound()!.roundJudge?.pID)!;
	const playAll = (game: Game, except?: string) => {
		for (const s of sessions) if (s !== except) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
	};
	const score = (game: Game) => sessions.map(s => game.players[s].score).reduce((a, b) => a + b, 0);
	const flush = () => new Promise<void>(resolve => queueMicrotask(resolve));

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('skips the round, with nobody scoring, when a judge who is still here never picks', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		playAll(game, judge);
		expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);

		vi.advanceTimersByTime(ROUND * 1000 - 1);
		expect(game.rounds[0].active).toBe(true);
		vi.advanceTimersByTime(1);

		expect(game.rounds[0].active).toBe(false);
		expect(score(game)).toBe(0);
		expect(notifier).toHaveBeenCalledWith(true, 'Judge ran out of time - round skipped');
		const next = game.getLatestRound()!;
		expect(next.roundNum).toBe(2);
		expect(next.notice).toBe(`${game.players[judge].name} ran out of time, so this round was skipped.`);
	});

	it('gives the judge the full round length, counting down', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		vi.advanceTimersByTime(4000); // players took a while; the judge still gets the full time
		playAll(game, judge);
		expect(game.getPlayerRoundState(judge)?.timeLeft).toBe(ROUND);
		vi.advanceTimersByTime(3000);
		expect(game.getPlayerRoundState(judge)?.timeLeft).toBe(ROUND - 3);
	});

	it('starts the judge\'s countdown when the play timer runs out too', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		const [first] = sessions.filter(s => s !== judge);
		game.playCard(cardsForPrompt(game, game.players[first]), first, vi.fn());
		vi.advanceTimersByTime(ROUND * 1000);
		expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);
		expect(game.getPlayerRoundState(judge)?.timeLeft).toBe(ROUND);
		vi.advanceTimersByTime(ROUND * 1000);
		expect(game.rounds[0].active).toBe(false);
	});

	it('stops the countdown once the judge picks', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		playAll(game, judge);
		game.judgeSelectCard(judge, game.rounds[0].otherPlayerCards![0].id, vi.fn());
		vi.advanceTimersByTime(ROUND * 1000 * 3);
		expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);
		expect(score(game)).toBe(1);
		expect(notifier).not.toHaveBeenCalledWith(true, 'Judge ran out of time - round skipped');
	});

	it('waits for the judge in parties with no timer', async () => {
		const game = await makeGame({}, null);
		const judge = judgeOf(game);
		playAll(game, judge);
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);
		expect(game.getPlayerRoundState(judge)?.timeLeft).toBe(0);
	});

	it('does not skip again when the judge leaves first', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		const present = new Set(sessions);
		game.setPresenceProvider(() => present);
		playAll(game, judge);
		await flush();
		present.delete(judge);
		game.checkPresence();
		expect(game.rounds[0].active).toBe(false);

		vi.advanceTimersByTime(ROUND * 1000);
		expect(notifier).not.toHaveBeenCalledWith(true, 'Judge ran out of time - round skipped');
	});

	it('ends the game when the judge runs out of time on the Happy Ending haiku', async () => {
		const game = await makeGame({ happyEnding: true });
		game.endGameWithHaiku('s1', vi.fn());
		const haiku = game.rounds.slice(-1)[0];
		const judge = sessions.find(s => game.players[s].pID === haiku.roundJudge?.pID)!;
		const roundsBefore = game.rounds.length;
		playAll(game, judge);
		expect(haiku.roundState).toBe(JUDGE_SELECTING);

		vi.advanceTimersByTime(ROUND * 1000);

		expect(haiku.roundState).toBe(VIEWING_WINNER);
		expect(game.rounds).toHaveLength(roundsBefore);
		expect(notifier).toHaveBeenCalledWith(true, 'Judge ran out of time - game over');
	});
});

describe('Game - voting timer', () => {
	const sessions = ['s1', 's2', 's3', 's4'];
	const ROUND = 10; // seconds
	let notifier: ReturnType<typeof vi.fn<CallbackType>>;

	const makeGame = async (rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>, roundTimer: number | null = ROUND) => {
		notifier = vi.fn<CallbackType>();
		const game = new Game('VOTE01', 60, notifier, {
			...DEFAULT_GAME_CONFIG,
			roundTimer,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		return game;
	};
	// Everyone plays, in seat order, so s1's answer is the earliest played.
	const playAll = (game: Game) => {
		for (const s of sessions) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
	};
	const cardOf = (game: Game, session: string) =>
		game.getLatestRound()!.otherPlayerCards!.find(card => card.owner?.pID === game.players[session].pID)!.id;
	// Every card of a player's answer: a Pick 2 or Pick 3 answer goes out whole.
	const answerOf = (game: Game, session: string) =>
		game.getLatestRound()!.otherPlayerCards!.filter(card => card.owner?.pID === game.players[session].pID).map(card => card.id);
	const vote = (game: Game, voter: string, forAnswerOf: string) => game.judgeSelectCard(voter, cardOf(game, forAnswerOf), vi.fn());
	const score = (game: Game) => sessions.map(s => game.players[s].score).reduce((a, b) => a + b, 0);

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	describe('God is Dead', () => {
		it('gives the voters the full round length, counting down', async () => {
			const game = await makeGame({ godIsDead: true });
			vi.advanceTimersByTime(4000); // playing took a while; voting still gets the full time
			playAll(game);
			expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND);
			vi.advanceTimersByTime(3000);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND - 3);
		});

		it('decides by the votes cast so far when someone still here never votes', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			vote(game, 's1', 's3');
			vote(game, 's2', 's3');
			vote(game, 's4', 's1');

			vi.advanceTimersByTime(ROUND * 1000 - 1);
			expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);
			vi.advanceTimersByTime(1);

			expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);
			expect(game.rounds[0].winner).toBe('P3');
			expect(game.players.s3.score).toBe(1);
			expect(notifier).toHaveBeenCalledWith(true, 'P3 won with 2 votes!');
		});

		it('gives a tie to the earliest-played answer', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			vote(game, 's1', 's3');
			vote(game, 's3', 's2');
			vi.advanceTimersByTime(ROUND * 1000);
			expect(game.rounds[0].winner).toBe('P2');
			expect(score(game)).toBe(1);
		});

		it('skips the round, with nobody scoring, when nobody votes', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			vi.advanceTimersByTime(ROUND * 1000);

			expect(game.rounds[0].active).toBe(false);
			expect(score(game)).toBe(0);
			expect(notifier).toHaveBeenCalledWith(true, 'Nobody voted - round skipped');
			const next = game.getLatestRound()!;
			expect(next.roundNum).toBe(2);
			expect(next.notice).toBe('Nobody voted, so this round was skipped.');
		});

		it('decides once when the last vote comes in just before time runs out', async () => {
			const game = await makeGame({ godIsDead: true });
			playAll(game);
			notifier.mockClear(); // playing announces the vote; only the timeout should notify after
			vi.advanceTimersByTime(ROUND * 1000 - 1);
			for (const s of sessions) vote(game, s, 's4');
			expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);

			vi.advanceTimersByTime(ROUND * 1000 * 3);
			expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);
			expect(game.players.s4.score).toBe(1);
			expect(score(game)).toBe(1);
			expect(notifier).not.toHaveBeenCalled();
		});

		it('waits for every vote in parties with no timer', async () => {
			const game = await makeGame({ godIsDead: true }, null);
			playAll(game);
			vote(game, 's1', 's2');
			vi.advanceTimersByTime(60 * 60 * 1000);
			expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(0);
		});

		it('ends the game when nobody votes on the Happy Ending haiku', async () => {
			const game = await makeGame({ godIsDead: true, happyEnding: true });
			game.endGameWithHaiku('s1', vi.fn());
			const haiku = game.rounds.slice(-1)[0];
			const roundsBefore = game.rounds.length;
			playAll(game);
			expect(haiku.roundState).toBe(JUDGE_SELECTING);

			vi.advanceTimersByTime(ROUND * 1000);

			expect(haiku.roundState).toBe(VIEWING_WINNER);
			expect(game.rounds).toHaveLength(roundsBefore);
			expect(notifier).toHaveBeenCalledWith(true, 'Nobody voted - game over');
		});
	});

	describe('Survival of the Fittest', () => {
		it('eliminates the most-voted answer when time runs out, then times the next vote afresh', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			playAll(game);
			const round = game.rounds[0];
			expect(round.roundState).toBe(ELIMINATION_VOTING);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND);
			vote(game, 's1', 's4');
			vote(game, 's2', 's4');
			vote(game, 's3', 's1');

			vi.advanceTimersByTime(ROUND * 1000);

			expect(round.eliminatedCards).toEqual(answerOf(game, 's4'));
			expect(round.eliminationRound).toBe(2);
			expect(round.roundState).toBe(ELIMINATION_VOTING);
			expect(notifier).toHaveBeenCalledWith(true, 'Answer eliminated! 3 answers remaining. Vote again!');
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND);
		});

		it('restarts the countdown when everyone votes before time runs out', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			playAll(game);
			vi.advanceTimersByTime(ROUND * 1000 - 1000);
			for (const s of sessions) vote(game, s, 's2');
			expect(game.rounds[0].eliminationRound).toBe(2);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND);

			// The first vote's timer is gone: one more second doesn't decide the second vote.
			vi.advanceTimersByTime(1000);
			expect(game.rounds[0].eliminationRound).toBe(2);
			expect(game.rounds[0].eliminatedCards).toEqual(answerOf(game, 's2'));
		});

		it('times the next vote afresh when the elimination is decided because the last voter left', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			const present = new Set(sessions);
			game.setPresenceProvider(() => present);
			playAll(game);
			vi.advanceTimersByTime(4000);
			for (const s of ['s1', 's2', 's3']) vote(game, s, 's2');
			present.delete('s4');
			game.checkPresence();

			expect(game.rounds[0].eliminationRound).toBe(2);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(ROUND);
			vi.advanceTimersByTime(ROUND * 1000 - 4000);
			expect(game.rounds[0].eliminationRound).toBe(2); // the first vote's timer is gone
		});

		it('skips the round, with nobody scoring, when nobody votes', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			playAll(game);
			vi.advanceTimersByTime(ROUND * 1000);

			expect(game.rounds[0].active).toBe(false);
			expect(score(game)).toBe(0);
			expect(notifier).toHaveBeenCalledWith(true, 'Nobody voted - round skipped');
			expect(game.getLatestRound()!.notice).toBe('Nobody voted, so this round was skipped.');
		});

		it('crowns the last answer standing when the final vote times out', async () => {
			const game = await makeGame({ survivalOfTheFittest: true });
			playAll(game);
			for (const out of ['s4', 's3']) {
				vote(game, 's1', out);
				vi.advanceTimersByTime(ROUND * 1000);
			}
			vote(game, 's1', 's2');
			vi.advanceTimersByTime(ROUND * 1000);

			expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);
			expect(game.rounds[0].winner).toBe('P1');
			expect(score(game)).toBe(1);
		});

		it('waits for every vote in parties with no timer', async () => {
			const game = await makeGame({ survivalOfTheFittest: true }, null);
			playAll(game);
			vote(game, 's1', 's2');
			vi.advanceTimersByTime(60 * 60 * 1000);
			expect(game.rounds[0].roundState).toBe(ELIMINATION_VOTING);
			expect(game.rounds[0].eliminationRound).toBe(1);
			expect(game.getPlayerRoundState('s1')?.timeLeft).toBe(0);
		});
	});
});

describe('Game - seating a new player', () => {
	let game: Game;

	beforeEach(async () => {
		game = new Game('SEAT01', 60, vi.fn<CallbackType>(), DEFAULT_GAME_CONFIG);
		await game.initialize();
	});

	it('seats a player with a full hand and says so', () => {
		expect(game.addNewPlayer('Alice', 'seat-1')).toBe(true);
		expect(game.players['seat-1'].cards).toHaveLength(DEFAULT_GAME_CONFIG.handSize);
	});

	it('refuses a player the deck cannot deal a full hand, taking no cards', () => {
		game.ACardDeck = game.ACardDeck.slice(0, DEFAULT_GAME_CONFIG.handSize - 1);
		expect(game.addNewPlayer('Alice', 'seat-1')).toBe(false);
		expect(game.players['seat-1']).toBeUndefined();
		expect(game.ACardDeck).toHaveLength(DEFAULT_GAME_CONFIG.handSize - 1);
	});

	it('seats a player when the deck holds exactly one hand', () => {
		game.ACardDeck = game.ACardDeck.slice(0, DEFAULT_GAME_CONFIG.handSize);
		expect(game.addNewPlayer('Alice', 'seat-1')).toBe(true);
		expect(game.ACardDeck).toHaveLength(0);
	});

	it('still counts a seated player as seated once the deck runs out', () => {
		game.addNewPlayer('Alice', 'seat-1');
		game.ACardDeck = [];
		expect(game.addNewPlayer('Alice', 'seat-1')).toBe(true);
		expect(game.players['seat-1'].cards).toHaveLength(DEFAULT_GAME_CONFIG.handSize);
	});

	it('keeps a seated player\'s number and hand when they join again', () => {
		game.addNewPlayer('Alice', 'seat-1');
		const { pID, cards } = game.players['seat-1'];
		const deckLeft = game.ACardDeck.length;
		expect(game.addNewPlayer('Alice', 'seat-1')).toBe(true);
		expect(game.players['seat-1'].pID).toBe(pID);
		expect(game.players['seat-1'].cards).toEqual(cards);
		expect(game.ACardDeck).toHaveLength(deckLeft);
	});

	it('refuses a missing name or session', () => {
		expect(game.addNewPlayer(undefined as unknown as string, 'seat-1')).toBe(false);
		expect(game.addNewPlayer('Alice', undefined as unknown as string)).toBe(false);
	});
});

describe('Game - Serious Business', () => {
	const sessions = ['s1', 's2', 's3', 's4', 's5'];

	const newGame = async (players = 5, config: Partial<typeof DEFAULT_GAME_CONFIG> = {}, rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}) => {
		const game = new Game('SRS1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			...config,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, seriousBusiness: true, ...rules },
		});
		await game.initialize();
		sessions.slice(0, players).forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		return game;
	};
	const judgeSession = (game: Game) => {
		const judgePID = game.getLatestRound()?.roundJudge?.pID;
		return Object.keys(game.players).find(s => game.players[s].pID === judgePID)!;
	};
	// Everyone but the judge plays, which moves the round to judging.
	const playAll = (game: Game) => {
		const judge = judgeSession(game);
		for (const s of Object.keys(game.players)) {
			if (s !== judge) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
		}
		return game.getLatestRound()!;
	};
	// One played card per given session, in that order.
	const cardOf = (game: Game, session: string) =>
		game.getLatestRound()!.otherPlayerCards!.find(c => c.owner?.pID === game.players[session].pID)!.id;
	const rank = (game: Game, cardIDs: unknown, session = judgeSession(game)) => {
		const cb = vi.fn<CallbackType>();
		game.judgeRankCards(session, cardIDs, cb);
		return cb;
	};

	afterEach(() => {
		vi.useRealTimers();
	});

	it('scores the top three answers 3, 2 and 1 and names first place the winner', async () => {
		const game = await newGame();
		const round = playAll(game);
		expect(round.roundState).toBe(JUDGE_SELECTING);
		const cb = rank(game, ['s4', 's2', 's5'].map(s => cardOf(game, s)));

		expect(cb).toHaveBeenCalledWith(true, 'P4 won this round!');
		expect(round.roundState).toBe(VIEWING_WINNER);
		expect(round.winner).toBe('P4');
		expect(round.rankings?.map(r => [r.name, r.points])).toEqual([['P4', 3], ['P2', 2], ['P5', 1]]);
		expect(sessions.map(s => game.players[s].score)).toEqual([0, 2, 0, 3, 1]);
		expect(game.getPlayerRoundState('s3')?.rankings).toEqual(round.rankings);
		expect(game.getPlayerRoundState('s3')?.playerScores?.find(p => p.name === 'P4')?.score).toBe(3);
	});

	it('ranks every answer when fewer than three players played', async () => {
		const game = await newGame(3);
		playAll(game);
		expect(rank(game, [cardOf(game, 's2')])).toHaveBeenCalledWith(false, 'Rank the top 2 answers');
		const cb = rank(game, [cardOf(game, 's3'), cardOf(game, 's2')]);
		expect(cb).toHaveBeenCalledWith(true, 'P3 won this round!');
		expect([game.players.s2.score, game.players.s3.score]).toEqual([2, 3]);
	});

	it('ranks a Pick 2 answer as one entry, with both cards', async () => {
		const game = await newGame(4);
		const round = game.getLatestRound()!;
		round.QCard = { ...round.QCard!, numAnswers: 2 };
		playAll(game);
		rank(game, ['s2', 's3', 's4'].map(s => cardOf(game, s)));
		expect(round.rankings?.map(r => r.cards.length)).toEqual([2, 2, 2]);
		expect(round.winningCards).toHaveLength(2);
		expect(round.rankings?.[0].cards.every(c => c.owner?.pID === game.players.s2.pID)).toBe(true);
	});

	it('refuses a ranking that names the same player twice', async () => {
		const game = await newGame(4);
		const round = game.getLatestRound()!;
		round.QCard = { ...round.QCard!, numAnswers: 2 };
		playAll(game);
		const [a, b] = round.otherPlayerCards!.filter(c => c.owner?.pID === game.players.s2.pID).map(c => c.id);
		expect(rank(game, [a, b, cardOf(game, 's3')])).toHaveBeenCalledWith(false, 'Each answer can only be ranked once');
		expect(rank(game, [a, a, cardOf(game, 's3')])).toHaveBeenCalledWith(false, 'Each answer can only be ranked once');
		expect(round.roundState).toBe(JUDGE_SELECTING);
		expect(sessions.slice(0, 4).map(s => game.players[s].score)).toEqual([0, 0, 0, 0]);
	});

	it('refuses rankings of the wrong length, unplayed cards and malformed input', async () => {
		const game = await newGame();
		const round = playAll(game);
		const ids = ['s2', 's3', 's4', 's5'].map(s => cardOf(game, s));
		expect(rank(game, ids)).toHaveBeenCalledWith(false, 'Rank the top 3 answers');
		expect(rank(game, ids.slice(0, 2))).toHaveBeenCalledWith(false, 'Rank the top 3 answers');
		expect(rank(game, [ids[0], ids[1], -1])).toHaveBeenCalledWith(false, 'Selected card was not played this round');
		for (const bad of [null, undefined, 'abc', "1; DROP TABLE cards", { 0: ids[0] }, [String(ids[0]), ids[1], ids[2]]]) {
			expect(rank(game, bad).mock.calls[0][0]).toBe(false);
		}
		expect(round.roundState).toBe(JUDGE_SELECTING);
		expect(round.rankings).toBeUndefined();
	});

	it('only lets the judge rank, and only while judging', async () => {
		const game = await newGame();
		const early = rank(game, []);
		expect(early).toHaveBeenCalledWith(false, 'Cannot rank answers in current game phase');
		playAll(game);
		const ids = ['s2', 's3', 's4'].map(s => cardOf(game, s));
		expect(rank(game, ids, 's2')).toHaveBeenCalledWith(false, 'You are not the judge for this round');
		expect(rank(game, ids, 'nobody')).toHaveBeenCalledWith(false, 'No active round found');
		rank(game, ids);
		expect(rank(game, ids)).toHaveBeenCalledWith(false, 'Cannot rank answers in current game phase');
		expect(game.players.s2.score).toBe(3);
	});

	it('refuses an empty ranking when no answers are in', async () => {
		const game = await newGame();
		const round = game.getLatestRound()!;
		round.roundState = JUDGE_SELECTING;
		expect(rank(game, [])).toHaveBeenCalledWith(false, 'There are no answers to rank');
		expect(round.rankings).toBeUndefined();
	});

	it('makes the judge rank instead of picking one winner', async () => {
		const game = await newGame();
		playAll(game);
		const cb = vi.fn<CallbackType>();
		game.judgeSelectCard(judgeSession(game), cardOf(game, 's2'), cb);
		expect(cb).toHaveBeenCalledWith(false, 'Serious Business is on: rank the top answers instead');
	});

	it('refuses a ranking when the rule is off', async () => {
		const game = await newGame(5, {}, { seriousBusiness: false });
		playAll(game);
		expect(rank(game, ['s2', 's3', 's4'].map(s => cardOf(game, s)))).toHaveBeenCalledWith(false, 'Serious Business is not on');
	});

	it('skips the round, scoring nobody, when the judge runs out of time', async () => {
		vi.useFakeTimers();
		const game = await newGame();
		const round = playAll(game);
		vi.advanceTimersByTime(61_000);
		expect(round.rankings).toBeUndefined();
		expect(sessions.map(s => game.players[s].score)).toEqual([0, 0, 0, 0, 0]);
		game.getLatestRound();
		expect(game.getLatestRound()).not.toBe(round);
		expect(game.getLatestRound()?.notice).toMatch(/ran out of time/);
	});

	it('ends the game when a ranking takes someone to the winning score', async () => {
		const game = await newGame(5, { winningScore: 3 });
		playAll(game);
		rank(game, ['s3', 's2', 's4'].map(s => cardOf(game, s)));
		expect(game.getGameWinners()).toEqual(['P3']);
	});

	it('lets Rebooting the Universe spend one of a ranked win\'s points', async () => {
		const game = await newGame(5, {}, { rebootingTheUniverse: true });
		playAll(game);
		rank(game, ['s2', 's3', 's4'].map(s => cardOf(game, s)));
		const cb = vi.fn<CallbackType>();
		game.rebootHand('s2', cb);
		expect(cb.mock.calls[0][0]).toBe(true);
		expect(game.players.s2.score).toBe(2);
		game.rebootHand('s4', vi.fn());
		expect(game.players.s4.score).toBe(0);
		const broke = vi.fn<CallbackType>();
		game.rebootHand('s4', broke);
		expect(broke).toHaveBeenCalledWith(false, 'You need at least 1 point to reboot your hand');
	});

	it('starts every player at zero again for a rematch', async () => {
		const game = await newGame(5, { winningScore: 3 });
		playAll(game);
		rank(game, ['s2', 's3', 's4'].map(s => cardOf(game, s)));
		await game.restartGame(judgeSession(game), vi.fn());
		expect(sessions.map(s => game.players[s].score)).toEqual([0, 0, 0, 0, 0]);
	});
});

describe('Game - the host removes a player', () => {
	const sessions = ['s1', 's2', 's3', 's4', 's5'];
	type Rules = Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>;

	const newGame = async (players = 4, rules: Rules = {}) => {
		const notifier = vi.fn<CallbackType>();
		const game = new Game('KICK1', 60, notifier, {
			...DEFAULT_GAME_CONFIG,
			roundTimer: null,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		sessions.slice(0, players).forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		game.start();
		return game;
	};
	const pIDOf = (game: Game, session: string) => game.players[session].pID as number;
	const remove = (game: Game, session: string) => game.removePlayer('s1', pIDOf(game, session));
	const play = (game: Game, ...who: string[]) => who.forEach(s => game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn()));
	const cardOf = (game: Game, session: string) =>
		game.getLatestRound()!.otherPlayerCards!.find(c => c.owner?.pID === pIDOf(game, session))!.id;
	const vote = (game: Game, voter: string, forSession: string) => game.judgeSelectCard(voter, cardOf(game, forSession), vi.fn());
	const judgeName = (game: Game) => game.getLatestRound()!.roundJudge?.name;
	const nextRound = (game: Game) => { game.endRound(vi.fn()); return game.getLatestRound()!; };
	const answerCards = (game: Game) => game.ACardDeck.length
		+ Object.values(game.players).reduce((n: number, p: any) => n + p.cards.length, 0)
		+ (game.rounds.at(-1)?.active ? game.rounds.at(-1)!.otherPlayerCards!.length : 0);

	describe('who can remove whom', () => {
		it('lets only the host remove players', async () => {
			const game = await newGame();
			for (const session of ['s2', 'outsider', '', '__proto__x']) {
				expect(game.removePlayer(session, pIDOf(game, 's3'))).toMatch(/Only the host/);
			}
			expect(game.getPlayer('s3')).not.toBeNull();
		});

		it('refuses the stand-in host while the real one still counts, and allows them after', async () => {
			const game = await newGame();
			expect(game.removePlayer('s2', pIDOf(game, 's1'), new Set(['s1', 's2', 's3']))).toMatch(/Only the host/);
			expect(game.removePlayer('s2', pIDOf(game, 's1'), new Set(['s2', 's3']))).toBeNull();
			expect(game.getPlayer('s1')).toBeNull();
		});

		it('refuses removing yourself', async () => {
			const game = await newGame();
			expect(remove(game, 's1')).toMatch(/yourself/);
		});

		it.each([99, -1, null, undefined, '1', '', NaN, {}, [1], "1'; DROP TABLE players;--"])('refuses %j, which is nobody\'s seat', async (pID) => {
			const game = await newGame();
			expect(game.removePlayer('s1', pID)).toMatch(/isn't in this party/);
			expect(Object.keys(game.players)).toHaveLength(4);
		});

		it('refuses once the game is over, so a win can\'t be undone', async () => {
			const game = await newGame();
			game.getLatestRound();
			play(game, 's2', 's3', 's4');
			game.players.s2.score = 9;
			vote(game, 's1', 's2');
			expect(game.getGameWinners()).toEqual(['P2']);
			expect(remove(game, 's2')).toMatch(/game is over/);
			expect(game.getGameWinners()).toEqual(['P2']);
		});

		it('keeps them out of the party, and out of later rounds and rematches', async () => {
			const game = await newGame();
			expect(remove(game, 's3')).toBeNull();
			expect(game.addNewPlayer('Back again', 's3')).toBe(false);
			expect(game.getPlayerRoundState('s3')).toBeNull();
			const cb = vi.fn();
			game.playCard(1, 's3', cb);
			expect(cb).toHaveBeenCalledWith(false, expect.any(String));
		});
	});

	describe('seats', () => {
		it('never gives a new player a seat someone else has or had', async () => {
			const game = await newGame();
			remove(game, 's2');
			game.addNewPlayer('P5', 's5');
			expect(Object.values(game.players).map((p: any) => p.pID)).toEqual([0, 2, 3, 4]);
		});

		it('passes judging to the next occupied seat, with no turn skipped or repeated', async () => {
			const game = await newGame(5);
			expect(judgeName(game)).toBe('P1');
			nextRound(game);
			expect(judgeName(game)).toBe('P2');
			remove(game, 's3');
			const judges = [1, 2, 3, 4, 5].map(() => nextRound(game).roundJudge?.name);
			expect(judges).toEqual(['P4', 'P5', 'P1', 'P2', 'P4']);
		});
	});

	describe('while playing', () => {
		it('skips the round when they were the judge, and says why', async () => {
			const game = await newGame();
			game.getLatestRound();
			nextRound(game); // P2 judges
			play(game, 's3');
			remove(game, 's2');
			const round = game.getLatestRound()!;
			expect(round.roundNum).toBe(3);
			expect(round.roundJudge?.name).toBe('P3');
			expect(round.notice).toBe('P2 was removed by the host, so this round was skipped.');
			expect(Object.values(game.players).every((p: any) => p.score === 0)).toBe(true);
		});

		it('moves on to judging when they were the last one to play', async () => {
			const game = await newGame();
			game.getLatestRound();
			play(game, 's2', 's3');
			remove(game, 's4');
			const round = game.getLatestRound()!;
			expect(round.roundState).toBe(JUDGE_SELECTING);
			expect(round.notice).toBe('P4 was removed by the host.');
		});

		it('puts their hand and answer back in the deck, with no owner on them', async () => {
			const game = await newGame();
			game.getLatestRound();
			play(game, 's2');
			const before = answerCards(game);
			remove(game, 's2');
			expect(game.getLatestRound()!.otherPlayerCards).toEqual([]);
			expect(answerCards(game)).toBe(before);
			expect(game.ACardDeck.every(card => !('owner' in card))).toBe(true);
			expect(game.getLatestRound()!.roundState).toBe('players-selecting');
		});
	});

	describe('while the judge is picking', () => {
		it('takes their answer away and leaves the rest to the judge', async () => {
			const game = await newGame();
			game.getLatestRound();
			play(game, 's2', 's3', 's4');
			const gone = cardOf(game, 's2');
			remove(game, 's2');
			const cb = vi.fn();
			game.judgeSelectCard('s1', gone, cb);
			expect(cb).toHaveBeenCalledWith(false, expect.any(String));
			vote(game, 's1', 's3');
			expect(game.players.s3.score).toBe(1);
		});

		it('skips the round when theirs was the only answer', async () => {
			const game = await newGame();
			game.setPresenceProvider(() => new Set(['s1', 's2']));
			game.getLatestRound();
			play(game, 's2');
			game.checkPresence();
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
			game.setPresenceProvider(() => new Set(sessions));
			remove(game, 's2');
			expect(game.getLatestRound()!.notice).toMatch(/P2 was removed by the host, so this round was skipped/);
			expect(game.getLatestRound()!.roundState).toBe('players-selecting');
		});

		it('asks for a shorter Serious Business ranking', async () => {
			const game = await newGame(4, { seriousBusiness: true });
			game.getLatestRound();
			play(game, 's2', 's3', 's4');
			remove(game, 's4');
			const cb = vi.fn();
			game.judgeRankCards('s1', [cardOf(game, 's3'), cardOf(game, 's2')], cb);
			expect(cb).toHaveBeenCalledWith(true, expect.any(String));
			expect([game.players.s3.score, game.players.s2.score]).toEqual([3, 2]);
		});
	});

	describe('while everyone is voting', () => {
		it('God is Dead: drops their vote and votes for them, whose voters vote again', async () => {
			const game = await newGame(4, { godIsDead: true });
			game.getLatestRound();
			play(game, 's1', 's2', 's3', 's4');
			vote(game, 's4', 's3');
			vote(game, 's1', 's4');
			vote(game, 's2', 's3');
			remove(game, 's4');
			expect(Object.keys(game.getLatestRound()!.votes!)).toEqual(['s2']);
			vote(game, 's3', 's2');
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
			vote(game, 's1', 's2');
			expect(game.getLatestRound()!.winner).toBe('P2');
		});

		it('God is Dead: decides the round when only their vote was missing', async () => {
			const game = await newGame(4, { godIsDead: true });
			game.getLatestRound();
			play(game, 's1', 's2', 's3', 's4');
			vote(game, 's1', 's2');
			vote(game, 's2', 's3');
			vote(game, 's3', 's2');
			remove(game, 's4');
			expect(game.getLatestRound()!).toMatchObject({ roundState: VIEWING_WINNER, winner: 'P2' });
		});

		it('Survival: the last other answer wins when theirs goes', async () => {
			const game = await newGame(4, { survivalOfTheFittest: true });
			game.getLatestRound();
			play(game, 's1', 's2', 's3', 's4');
			for (const out of ['s1', 's2']) sessions.slice(0, 4).forEach(s => vote(game, s, out));
			expect(game.getLatestRound()!.roundState).toBe(ELIMINATION_VOTING);
			remove(game, 's4');
			expect(game.getLatestRound()!).toMatchObject({ roundState: VIEWING_WINNER, winner: 'P3' });
			expect(game.players.s3.score).toBe(1);
		});

		it('Survival: removing someone already eliminated keeps the vote going', async () => {
			const game = await newGame(4, { survivalOfTheFittest: true });
			game.getLatestRound();
			play(game, 's1', 's2', 's3', 's4');
			sessions.slice(0, 4).forEach(s => vote(game, s, 's4'));
			remove(game, 's4');
			const round = game.getLatestRound()!;
			expect(round.roundState).toBe(ELIMINATION_VOTING);
			expect(round.eliminatedCards).toEqual([]);
		});
	});

	it('leaves a decided round on screen, and tells everyone next round', async () => {
		const game = await newGame();
		game.getLatestRound();
		play(game, 's2', 's3', 's4');
		vote(game, 's1', 's2');
		remove(game, 's2');
		expect(game.getLatestRound()!).toMatchObject({ roundState: VIEWING_WINNER, winner: 'P2' });
		expect(game.getPlayerRoundState('s1')!.playerScores!.map(p => p.name)).toEqual(['P1', 'P3', 'P4']);
		expect(nextRound(game).notice).toBe('P2 was removed by the host.');
	});

	it('tells everyone about each of several removals between rounds', async () => {
		const game = await newGame(5);
		game.getLatestRound();
		play(game, 's2', 's3', 's4', 's5');
		vote(game, 's1', 's2');
		remove(game, 's4');
		remove(game, 's5');
		expect(nextRound(game).notice).toBe('P4 was removed by the host. P5 was removed by the host.');
	});

	describe('with fewer than three players left', () => {
		it('goes back to the lobby, then carries on with scores and judge order kept', async () => {
			const game = await newGame(3);
			game.getLatestRound();
			play(game, 's2', 's3');
			vote(game, 's1', 's2');
			nextRound(game); // P2 judges
			play(game, 's3');
			const before = answerCards(game);
			remove(game, 's3');
			expect(game.started).toBe(false);
			expect(game.lobbyNotice).toMatch(/P3 was removed by the host.*at least 3 players/);
			expect(game.getPlayerRoundState('s1')).toBeNull();
			expect(answerCards(game)).toBe(before);

			// A third player joining isn't enough: a stale game screen mustn't start a round early.
			game.addNewPlayer('P4', 's4');
			expect(game.lobbyNotice).toBeUndefined();
			const rounds = game.rounds.length;
			game.endRound(vi.fn());
			expect(game.getPlayerRoundState('s1')).toBeNull();
			expect(game.rounds).toHaveLength(rounds);

			game.start();
			expect(game.getPlayerRoundState('s1')!.playerScores!.map(p => p.score)).toEqual([0, 1, 0]);
			expect(judgeName(game)).toBe('P4');
		});

		it('refuses to start the haiku while waiting', async () => {
			const game = await newGame(3, { happyEnding: true });
			game.getLatestRound();
			remove(game, 's3');
			const cb = vi.fn();
			game.endGameWithHaiku('s1', cb);
			expect(cb).toHaveBeenCalledWith(false, expect.stringMatching(/3 players/));
		});

		it('lets the haiku, the last round, play out', async () => {
			const game = await newGame(3, { happyEnding: true });
			game.getLatestRound();
			game.endGameWithHaiku('s1', vi.fn());
			expect(judgeName(game)).toBe('P2');
			play(game, 's1');
			remove(game, 's3');
			expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
			vote(game, 's2', 's1');
			expect(game.getGameWinners()).toEqual(['P1']);
			expect(game.getPlayerRoundState('s1')!.gameWinners).toEqual(['P1']);
		});

		it('ends the haiku when only its judge is left', async () => {
			const game = await newGame(3, { happyEnding: true });
			game.getLatestRound();
			nextRound(game);
			nextRound(game); // P3 judges, so the haiku's judge is P1
			game.endGameWithHaiku('s1', vi.fn());
			expect(judgeName(game)).toBe('P1');
			remove(game, 's2');
			expect(game.getGameWinners()).toBeNull();
			remove(game, 's3');
			expect(game.getGameWinners()).toEqual(['P1']);
		});

		it('only shortens the list before the game has started', async () => {
			const game = new Game('KICK2', 60, vi.fn<CallbackType>(), DEFAULT_GAME_CONFIG);
			await game.initialize();
			['s1', 's2'].forEach(s => game.addNewPlayer(s, s));
			expect(remove(game, 's2')).toBeNull();
			expect(game.lobbyNotice).toBe('s2 was removed by the host.');
			['s3', 's4'].forEach(s => game.addNewPlayer(s, s));
			expect(game.getLatestRound()).not.toBeNull();
		});
	});
});

describe('Game - who played what stays hidden until the winner is shown', () => {
	const pick2 = { id: 99003, cardType: 'Q', text: '_ and _.', numAnswers: 2, expansion: 'Test' };
	const sessions = ['s1', 's2', 's3'];

	// God is Dead: all three play a Pick 2 answer, then vote.
	const votingGame = async () => {
		const game = new Game('ANON1', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, godIsDead: true },
		});
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		game.addNewPlayer('Bob', 's2');
		game.addNewPlayer('<script>alert(1)</script>', 's3');
		game.getLatestRound()!.QCard = pick2 as any;
		for (const s of sessions) game.playCard(game.players[s].cards.slice(0, 2).map((c: any) => c.id), s, vi.fn());
		expect(game.getLatestRound()!.roundState).toBe(JUDGE_SELECTING);
		return game;
	};
	const answers = (game: Game, s: string) => game.getPlayerRoundState(s)!.otherPlayerCards!;
	const realOwners = (game: Game) => game.getLatestRound()!.otherPlayerCards!;

	it('sends answers without names or seats while votes are open', async () => {
		const game = await votingGame();
		const shown = answers(game, 's1');
		expect(shown).toHaveLength(6);
		expect(shown.every(card => card.owner?.name === undefined)).toBe(true);
		// Stand-ins are card IDs, not seats (the next test checks exactly which ones).
		const ids = new Set(shown.map(card => card.id));
		expect(shown.every(card => ids.has(card.owner!.pID))).toBe(true);
		expect(JSON.stringify(shown)).not.toMatch(/Alice|Bob|script/);
		// Not in the order they were played, either: answers come in stand-in order.
		const standIns = shown.map(card => card.owner!.pID);
		expect(standIns).toEqual([...standIns].sort((a, b) => a - b));
	});

	it('keeps the cards of an answer in the order the player chose them', async () => {
		const game = new Game('ANON2', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, godIsDead: true },
		});
		await game.initialize();
		['Alice', 'Bob', 'Cath'].forEach((name, i) => game.addNewPlayer(name, sessions[i]));
		game.getLatestRound()!.QCard = pick2 as any;
		// Each player fills the blanks with their higher-numbered card first.
		const chosen = sessions.map(s => game.players[s].cards.slice(0, 2).map((c: any) => c.id).sort((a: number, b: number) => b - a));
		sessions.forEach((s, i) => game.playCard(chosen[i], s, vi.fn()));
		const shown = answers(game, 's1').map(card => card.id);
		for (const ids of chosen) expect(shown.indexOf(ids[1])).toBe(shown.indexOf(ids[0]) + 1);
	});

	it('gives each answer one stand-in id, the same on every screen', async () => {
		const game = await votingGame();
		const byStandIn = (s: string) => {
			const groups: { [id: number]: number[] } = {};
			for (const card of answers(game, s)) (groups[card.owner!.pID] ??= []).push(card.id);
			return groups;
		};
		const groups = byStandIn('s1');
		expect(Object.values(groups)).toHaveLength(3);
		for (const [standIn, ids] of Object.entries(groups)) {
			expect(ids).toHaveLength(2);
			expect(Number(standIn)).toBe(Math.min(...ids));
			// The cards in a group really are one player's answer.
			expect(new Set(realOwners(game).filter(c => ids.includes(c.id)).map(c => c.owner!.pID)).size).toBe(1);
		}
		expect(byStandIn('s2')).toEqual(groups);
		expect(byStandIn('s3')).toEqual(groups);
	});

	it('leaves the stored round untouched', async () => {
		const game = await votingGame();
		answers(game, 's1');
		expect(realOwners(game).every(card => typeof card.owner?.name === 'string')).toBe(true);
	});

	it('never sends the vote maps, which are keyed by session', async () => {
		const game = await votingGame();
		const bobsAnswer = realOwners(game).find(c => c.owner!.name === 'Bob')!;
		game.judgeSelectCard('s1', bobsAnswer.id, vi.fn());
		expect(Object.keys(game.getLatestRound()!.votes!)).toEqual(['s1']);
		const state = game.getPlayerRoundState('s2')!;
		expect(state).not.toHaveProperty('votes');
		expect(state).not.toHaveProperty('eliminationVotes');
		expect(JSON.stringify(state)).not.toContain('"s1"');
	});

	it('shows the real owners once the winner is shown', async () => {
		const game = await votingGame();
		const bobsAnswer = realOwners(game).find(c => c.owner!.name === 'Bob')!;
		for (const s of sessions) game.judgeSelectCard(s, bobsAnswer.id, vi.fn());
		const state = game.getPlayerRoundState('s1')!;
		expect(state.roundState).toBe(VIEWING_WINNER);
		expect(state.winner).toBe('Bob');
		expect(state.otherPlayerCards).toEqual(realOwners(game));
	});

	it('keeps your own answer marked as yours', async () => {
		const game = await votingGame();
		const mine = game.getPlayerRoundState('s2')!.playerChoice!;
		expect(mine.owner).toEqual({ name: 'Bob', pID: game.players.s2.pID });
	});
});

describe('Game - no player is sent cards they should not see', () => {
	const pick2 = { id: 99003, cardType: 'Q', text: '_ and _.', numAnswers: 2, expansion: 'Test' };
	const sessions = ['s1', 's2', 's3', 's4'];
	type Rules = Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>;

	const makeGame = async (rules: Rules = {}) => {
		const game = new Game('LEAK01', 60, vi.fn<CallbackType>(), {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
		});
		await game.initialize();
		sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		game.getLatestRound()!.QCard = pick2 as any;
		// Text no real card has, so finding it in a payload can only mean that card was sent.
		for (const s of sessions) game.players[s].cards.forEach((c: any) => { c.text = `secret-${c.id}-`; });
		return game;
	};
	const round = (game: Game) => game.rounds[game.rounds.length - 1];
	const playersOf = (game: Game) => sessions.filter(s => game.players[s].pID !== round(game).roundJudge?.pID);
	const play = (game: Game, s: string) =>
		game.playCard(game.players[s].cards.slice(0, 2).map((c: any) => c.id), s, vi.fn());

	const expectNoOtherHands = (game: Game) => {
		for (const viewer of sessions) {
			const payload = JSON.stringify(game.getPlayerRoundState(viewer));
			for (const other of sessions.filter(s => s !== viewer)) {
				expect(game.players[other].cards.length).toBeGreaterThan(0);
				for (const card of game.players[other].cards) {
					expect(payload).not.toContain(`"id":${card.id},`);
				}
			}
		}
	};
	const expectAnswersHidden = (game: Game, playedSoFar: number) => {
		for (const viewer of sessions) {
			const state = game.getPlayerRoundState(viewer)!;
			expect(state.otherPlayerCards).toEqual(
				Array.from({ length: playedSoFar }, (_, i) => ({ cardType: 'A', owner: { pID: i + 1 } }))
			);
			const payload = JSON.stringify(state);
			for (const card of round(game).otherPlayerCards!) {
				if (card.owner!.pID !== game.players[viewer].pID) expect(payload).not.toContain(card.text);
			}
		}
	};

	it.each<[string, Rules, string]>([
		['with a judge', {}, JUDGE_SELECTING],
		['in Serious Business', { seriousBusiness: true }, JUDGE_SELECTING],
		['in God is Dead', { godIsDead: true }, JUDGE_SELECTING],
		['in Survival of the Fittest', { survivalOfTheFittest: true }, ELIMINATION_VOTING],
	])('hides hands in every state, and answers until judging, %s', async (_name, rules, decidingState) => {
		const game = await makeGame(rules);
		const players = playersOf(game);

		expectNoOtherHands(game);
		expectAnswersHidden(game, 0);
		players.slice(0, -1).forEach((s, i) => {
			play(game, s);
			expectNoOtherHands(game);
			expectAnswersHidden(game, i + 1);
		});

		// The last answer opens judging, where everyone sees every answer.
		play(game, players[players.length - 1]);
		expect(round(game).roundState).toBe(decidingState);
		expectNoOtherHands(game);
		for (const s of sessions) {
			const shown = game.getPlayerRoundState(s)!.otherPlayerCards!.map(c => c.text).sort();
			expect(shown).toEqual(round(game).otherPlayerCards!.map(c => c.text).sort());
		}

		round(game).roundState = VIEWING_WINNER;
		expectNoOtherHands(game);
	});

	it('sends only the name and pID of the judge', async () => {
		const game = await makeGame();
		const judge = round(game).roundJudge!;
		for (const s of sessions) {
			expect(game.getPlayerRoundState(s)!.roundJudge).toEqual({ name: judge.name, pID: judge.pID });
		}
	});

	it('sends a null judge in the modes without one', async () => {
		for (const rules of [{ godIsDead: true }, { survivalOfTheFittest: true }]) {
			const game = await makeGame(rules);
			expect(game.getPlayerRoundState('s1')!.roundJudge).toBeNull();
		}
	});

	it('still sends your own answer, and leaves the stored round whole', async () => {
		const game = await makeGame();
		const [player] = playersOf(game);
		const judge = sessions.find(s => !playersOf(game).includes(s))!;
		const played = game.players[player].cards[0];
		play(game, player);
		expect(game.getPlayerRoundState(player)!.playerChoice).toMatchObject({ id: played.id, text: played.text });
		expect(round(game).otherPlayerCards).toHaveLength(2);
		expect(round(game).otherPlayerCards![0]).toMatchObject({ id: played.id, text: played.text });
		expect(round(game).roundJudge).toBe(game.players[judge]);
	});
});

describe('Game - saving and restoring across a restart', () => {
	const sessions = ['s1', 's2', 's3', 's4'];
	const ROUND = 10; // seconds

	const makeGame = async () => {
		const game = new Game('SAVE01', 60, vi.fn<CallbackType>(), { ...DEFAULT_GAME_CONFIG, roundTimer: ROUND });
		await game.initialize();
		sessions.forEach((s, i) => game.addNewPlayer(`P${i + 1}`, s));
		game.start();
		return game;
	};
	// What a restart does to it: through JSON and back.
	const restart = (game: Game, notifier = vi.fn<CallbackType>()) => {
		clearTimeout(game.roundTimer as ReturnType<typeof setTimeout>);
		return Game.fromSnapshot(JSON.parse(JSON.stringify(game.toSnapshot())), notifier);
	};
	const judgeOf = (game: Game) => sessions.find(s => game.players[s].pID === game.getLatestRound()!.roundJudge?.pID)!;

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('saves every field of the game except what belongs to the running process', async () => {
		const game = await makeGame();
		const processOnly = ['roundTimer', 'roundFinishedNotifier', 'presentSessions'];
		const state = Object.keys(game).filter(key => typeof (game as any)[key] !== 'function' && !processOnly.includes(key));
		expect(Object.keys(game.toSnapshot())).toEqual(expect.arrayContaining(state));
	});

	it('brings back players, hands, scores, decks and the round in progress', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		const [first] = sessions.filter(s => s !== judge);
		game.playCard(cardsForPrompt(game, game.players[first]), first, vi.fn());
		game.players[first].score = 2;

		const restored = restart(game);

		expect(restored.players).toEqual(game.players);
		expect(restored.QCardDeck).toEqual(game.QCardDeck);
		expect(restored.ACardDeck).toEqual(game.ACardDeck);
		expect(restored.started).toBe(true);
		const round = restored.getLatestRound()!;
		expect(round.roundNum).toBe(1);
		expect(round.otherPlayerCards).toEqual(game.rounds[0].otherPlayerCards);
		expect(round.roundJudge).toBe(restored.players[judge]);
		expect(restored.gameStartDate).toBeInstanceOf(Date);
		expect(restored.getPlayerRoundState(first)?.timeLeft).toBe(ROUND);
	});

	it('gives a round in play a fresh timer, which tells the party when it runs out', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		const [first] = sessions.filter(s => s !== judge);
		game.playCard(cardsForPrompt(game, game.players[first]), first, vi.fn());
		vi.advanceTimersByTime((ROUND - 2) * 1000); // most of the time had gone before the restart

		const notifier = vi.fn<CallbackType>();
		const restored = restart(game, notifier);
		vi.advanceTimersByTime(ROUND * 1000 - 1);
		expect(notifier).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(notifier).toHaveBeenCalledWith(true, 'Judge-selection time!');
		expect(restored.rounds[0].roundState).toBe(JUDGE_SELECTING);
	});

	it('gives a judge who was picking a fresh countdown', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		for (const s of sessions) if (s !== judge) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
		expect(game.rounds[0].roundState).toBe(JUDGE_SELECTING);

		const notifier = vi.fn<CallbackType>();
		const restored = restart(game, notifier);
		expect(restored.getPlayerRoundState(judge)?.timeLeft).toBe(ROUND);
		vi.advanceTimersByTime(ROUND * 1000);
		expect(notifier).toHaveBeenCalledWith(true, 'Judge ran out of time - round skipped');
	});

	it('keeps a finished round finished, with no timer', async () => {
		const game = await makeGame();
		const judge = judgeOf(game);
		for (const s of sessions) if (s !== judge) game.playCard(cardsForPrompt(game, game.players[s]), s, vi.fn());
		game.judgeSelectCard(judge, game.rounds[0].otherPlayerCards![0].id, vi.fn());
		expect(game.rounds[0].roundState).toBe(VIEWING_WINNER);

		const restored = restart(game);
		expect(restored.roundTimer).toBeNull();
		expect(restored.rounds[0].roundState).toBe(VIEWING_WINNER);
		expect(restored.rounds[0].roundEndTime).toBeInstanceOf(Date);
	});

	it('still keeps out players the host removed', async () => {
		const game = await makeGame();
		expect(game.removePlayer('s1', game.players.s4.pID)).toBeNull();
		const restored = restart(game);
		expect(restored.wasRemoved('s4')).toBe(true);
		expect(restored.addNewPlayer('P4', 's4')).toBe(false);
	});
});


describe('Game - moving a card within a hand', () => {
	const makeGame = async () => {
		const game = new Game('SHUFFLE', 60, vi.fn(), DEFAULT_GAME_CONFIG);
		await game.initialize();
		game.addNewPlayer('Alice', 's1');
		return game;
	};

	it('moves the card to its new position', async () => {
		const game = await makeGame();
		const before = [...game.players.s1.cards];
		const cb = vi.fn<CallbackType>();
		game.shuffleCard('s1', 0, before.length - 1, cb);
		expect(cb).toHaveBeenCalledWith(true, expect.any(String));
		expect(game.players.s1.cards).toEqual([...before.slice(1), before[0]]);
	});

	it.each<[string, unknown]>([
		['past the end', 1000], ['negative', -1], ['fractional', 0.5], ['a string', 'length'], ['null', null], ['missing', undefined],
	])('leaves the hand alone when a position is %s', async (_label, index) => {
		const game = await makeGame();
		const before = [...game.players.s1.cards];
		const cb = vi.fn<CallbackType>();
		game.shuffleCard('s1', index as number, 0, cb);
		game.shuffleCard('s1', 0, index as number, cb);
		expect(cb.mock.calls.map(([success]) => success)).toEqual([false, false]);
		expect(game.players.s1.cards).toEqual(before);
	});
});
