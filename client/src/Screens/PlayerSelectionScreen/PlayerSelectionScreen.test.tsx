import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG } from '@/types';
import type { RoundInterface } from './PlayerSelectionScreen';

// Capture the round-state callback so tests can replay server broadcasts.
let roundCallback: ((state: RoundInterface | null) => void) | undefined;
let discardCallback: ((data: { playerName: string; cardText: string }) => void) | undefined;
let resyncHandler: (() => void) | undefined;
const requestPlayerRoundState = vi.fn();
const rebootHand = vi.fn();
const restartGame = vi.fn();
const leaveParty = vi.fn();
const stopRoundState = vi.fn();
const stopGameUpdates = vi.fn();
const judgeRankCards = vi.fn();

const removePlayer = vi.fn();

vi.mock('@/api', () => ({
	getPlayerRoundState: (_code: string, cb: (state: RoundInterface | null) => void) => { roundCallback = cb; return stopRoundState; },
	newGameState: () => stopGameUpdates,
	leaveParty: (...args: unknown[]) => leaveParty(...args),
	onCardDiscarded: (cb: typeof discardCallback) => { discardCallback = cb; },
	offCardDiscarded: vi.fn(),
	discardCard: vi.fn(),
	endGameWithHaiku: vi.fn(),
	endRound: vi.fn(),
	judgeSelectCard: vi.fn(),
	judgeRankCards: (...args: unknown[]) => judgeRankCards(...args),
	playCard: vi.fn(),
	rebootHand: (...args: unknown[]) => rebootHand(...args),
	removePlayer: (...args: unknown[]) => removePlayer(...args),
	restartGame: (...args: unknown[]) => restartGame(...args),
	onResync: (handler: () => void) => { resyncHandler = handler; return () => { resyncHandler = undefined; }; },
	requestPlayerRoundState: (...args: unknown[]) => requestPlayerRoundState(...args),
}));

const { default: PlayerSelectionScreen, gameOverHeadline, NOTICE_MS, answersToRank, toggleRanking } = await import('./PlayerSelectionScreen');

const round = (overrides: Partial<RoundInterface> = {}): RoundInterface => ({
	cards: [{ cardType: 'A', id: 1, text: 'Puppies!' }],
	currentPlayerName: 'Alice',
	directions: '',
	gameConfig: { ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, rebootingTheUniverse: true } },
	headerText: '',
	otherPlayerCards: [],
	playerChoice: null,
	QCard: { cardType: 'Q', id: 7, text: 'What ruined the party? _', numAnswers: 1 },
	roundState: 'player-selecting',
	roundRole: 'player',
	roundJudge: { name: 'Bob', pID: 1 } as RoundInterface['roundJudge'],
	roundNum: 1,
	winner: '',
	winningCard: null,
	playerScores: [{ name: 'Alice', score: 2, pID: 0 }],
	...overrides,
});

const broadcast = (state: RoundInterface) => act(() => roundCallback?.(state));

const mountScreen = () => render(
	<MemoryRouter initialEntries={['/game/qaround1']}>
		<Routes>
			<Route path="/game/:partyCode" element={<PlayerSelectionScreen />} />
		</Routes>
	</MemoryRouter>
);

const renderScreen = async () => {
	render(
		<MemoryRouter initialEntries={['/game/qaround1']}>
			<Routes>
				<Route path="/game/:partyCode" element={<PlayerSelectionScreen />} />
			</Routes>
		</MemoryRouter>
	);
	await broadcast(round());
	await userEvent.click(await screen.findByRole('button', { name: /Trade a point for a new hand/ }));
	return screen.getByRole('alertdialog', { name: 'Trade a point?' });
};

describe('PlayerSelectionScreen confirm dialog', () => {
	beforeEach(() => {
		roundCallback = undefined;
		rebootHand.mockClear();
	});

	it('updates its text when the score changes while it is open', async () => {
		const dialog = await renderScreen();
		expect(dialog).toHaveAccessibleDescription(/from 2 to 1 point\./);
		await broadcast(round({ playerScores: [{ name: 'Alice', score: 3, pID: 0 }] }));
		expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(/from 3 to 2 points\./);
	});

	it('closes when the round moves on, and stays closed if it comes back', async () => {
		await renderScreen();
		await broadcast(round({ roundState: 'viewing-winner' }));
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
		await broadcast(round({ roundNum: 2 }));
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
		expect(rebootHand).not.toHaveBeenCalled();
	});

	it('closes when the player no longer has a point to trade', async () => {
		await renderScreen();
		await broadcast(round({ playerScores: [{ name: 'Alice', score: 0, pID: 0 }] }));
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
	});

	it('still trades the point when confirmed', async () => {
		await renderScreen();
		await userEvent.click(screen.getByRole('button', { name: 'Trade it' }));
		expect(rebootHand).toHaveBeenCalledWith('qaround1');
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
	});
});

describe('PlayerSelectionScreen trade button', () => {
	it('says "pt" for a single point', async () => {
		mountScreen();
		await broadcast(round({ playerScores: [{ name: 'Alice', score: 1, pID: 0 }] }));
		expect(await screen.findByRole('button', { name: /\(1 pt\)/ })).toBeInTheDocument();
	});
});

describe('PlayerSelectionScreen game over', () => {
	const finished = (overrides: Partial<RoundInterface> = {}) => round({
		roundState: 'viewing-winner',
		winner: 'Bob',
		winningCard: { cardType: 'A', id: 3, text: 'Fear itself.' },
		gameConfig: { ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, happyEnding: true } },
		...overrides,
	});

	it('announces the winner and offers a way home instead of another round', async () => {
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'] }));
		expect(await screen.findByText('Bob wins the game!')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Back to home' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Next round' })).toBeNull();
		expect(screen.queryByRole('button', { name: /haiku/i })).toBeNull();
		expect(screen.getByText(/Bob took the last round/)).toBeInTheDocument();
	});

	it('keeps Next round and the haiku button while the game is still going', async () => {
		mountScreen();
		await broadcast(finished({ gameWinners: null }));
		expect(await screen.findByText('Bob Won!')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Next round' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /haiku/i })).toBeInTheDocument();
	});

	it('lets the host start another game with the same party', async () => {
		restartGame.mockClear();
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: true, hostName: 'Alice' }));
		await userEvent.click(await screen.findByRole('button', { name: 'Play again' }));
		expect(restartGame).toHaveBeenCalledWith('qaround1', expect.any(Function));
		expect(screen.queryByText(/Waiting for/)).toBeNull();
	});

	it('tells the host why a new game did not start', async () => {
		restartGame.mockImplementationOnce((_code: string, onRefused: (message: string) => void) => onRefused('A new game needs at least 3 players'));
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: true, hostName: 'Alice' }));
		await userEvent.click(await screen.findByRole('button', { name: 'Play again' }));
		expect(screen.getByRole('alert')).toHaveTextContent('A new game needs at least 3 players');
	});

	it('tells everyone else who will start the next game', async () => {
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: false, hostName: 'Alice' }));
		expect(await screen.findByText('Waiting for Alice to start another game.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Back to home' })).toBeInTheDocument();
	});

	it('leaves the game-over screen when the rematch starts', async () => {
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: true, hostName: 'Alice', roundNum: 1, gameNum: 1 }));
		await broadcast(round({ roundNum: 1, gameNum: 2, playerScores: [{ name: 'Alice', score: 0, pID: 0 }] }));
		expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
		expect(screen.queryByText('Bob wins the game!')).toBeNull();
	});

	it('prints the host name as text, never markup', async () => {
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: false, hostName: '<img src=x onerror=alert(1)>' }));
		expect(await screen.findByText('Waiting for <img src=x onerror=alert(1)> to start another game.')).toBeInTheDocument();
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});

	it('leaves with a full page load so the party sees the player go', async () => {
		const assign = vi.fn();
		vi.stubGlobal('location', { ...window.location, assign });
		mountScreen();
		await broadcast(finished({ gameWinners: ['Bob'], isHost: true, hostName: 'Alice' }));
		await userEvent.click(await screen.findByRole('button', { name: 'Back to home' }));
		expect(assign).toHaveBeenCalledWith('/');
		vi.unstubAllGlobals();
	});

	it('says so when nobody played the last round', async () => {
		mountScreen();
		await broadcast(finished({ winner: '', winningCard: null, gameWinners: ['Alice', 'Bob', 'Cath'] }));
		expect(await screen.findByText(/Nobody played the last round/)).toBeInTheDocument();
	});
});

describe('gameOverHeadline', () => {
	it('names a single winner', () => {
		expect(gameOverHeadline(['Bob'])).toBe('Bob wins the game!');
	});
	it('lists everyone tied for the top score', () => {
		expect(gameOverHeadline(['Alice', 'Bob'])).toBe('Alice and Bob tie!');
		expect(gameOverHeadline(['Alice', 'Bob', 'Cath'])).toBe('Alice, Bob and Cath tie!');
	});
	it('prints names as text, never markup', async () => {
		mountScreen();
		await broadcast(round({ roundState: 'viewing-winner', winner: '<img src=x onerror=alert(1)>', gameWinners: ['<img src=x onerror=alert(1)>'] }));
		expect(await screen.findByText('<img src=x onerror=alert(1)> wins the game!')).toBeInTheDocument();
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});
});

describe('PlayerSelectionScreen discard notice', () => {
	it('shows the discarded card as text, not HTML entities', async () => {
		mountScreen();
		await broadcast(round());
		await act(() => discardCallback?.({ playerName: 'Bob', cardText: 'Tom &amp; Jerry&#39;s &lt;3' }));
		expect(await screen.findByText(`"Tom & Jerry's <3"`)).toBeInTheDocument();
	});
});

describe('PlayerSelectionScreen after a reconnect', () => {
	it('asks for the round again when the connection comes back, and stops when the screen closes', async () => {
		const { unmount } = mountScreen();
		await broadcast(round());
		act(() => resyncHandler?.());
		expect(requestPlayerRoundState).toHaveBeenCalledWith('qaround1');
		unmount();
		expect(resyncHandler).toBeUndefined();
	});

	it('leaves the party and stops listening for its updates when the screen closes', async () => {
		[leaveParty, stopRoundState, stopGameUpdates].forEach(mock => mock.mockClear());
		const { unmount } = mountScreen();
		await broadcast(round());
		expect(leaveParty).not.toHaveBeenCalled();
		unmount();
		expect(stopRoundState).toHaveBeenCalled();
		expect(stopGameUpdates).toHaveBeenCalled();
		expect(leaveParty).toHaveBeenCalledWith('qaround1');
	});
});

describe('PlayerSelectionScreen skipped-round notice', () => {
	it('says why the last round was skipped', async () => {
		mountScreen();
		await broadcast(round({ notice: 'Bob left, so this round was skipped.' }));
		// findBy: the screen shows Loading... until its drag-and-drop backend has loaded.
		expect(await screen.findByText('Bob left, so this round was skipped.')).toBeInTheDocument();
	});

	it('hides it once the round is decided, and shows nothing without one', async () => {
		mountScreen();
		await broadcast(round({ notice: 'Bob left, so this round was skipped.', roundState: 'viewing-winner', winner: 'Alice' }));
		expect(await screen.findByText('Alice Won!')).toBeInTheDocument();
		expect(screen.queryByText('Bob left, so this round was skipped.')).toBeNull();
		await broadcast(round());
		expect(screen.queryByText(/so this round was skipped/)).toBeNull();
	});

	it('shows the notice as text, not markup', async () => {
		mountScreen();
		await broadcast(round({ notice: '<img src=x onerror=alert(1)> left, so this round was skipped.' }));
		expect(await screen.findByText('<img src=x onerror=alert(1)> left, so this round was skipped.')).toBeInTheDocument();
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});
});

describe('PlayerSelectionScreen judging countdown', () => {
	it('shows the judge how long they have to pick', async () => {
		mountScreen();
		await broadcast(round({
			roundState: 'judge-selecting',
			roundRole: 'judge',
			timeLeft: 30,
			otherPlayerCards: [{ cardType: 'A', id: 2, text: 'Grandma', owner: { name: 'Cath', pID: 2 } } as RoundInterface['otherPlayerCards'][number]],
		}));
		expect(await screen.findByRole('timer', { name: '30 seconds left' })).toBeInTheDocument();
	});

	it('shows no countdown when the party has no timer', async () => {
		mountScreen();
		await broadcast(round({ roundState: 'judge-selecting', roundRole: 'judge', timeLeft: 0 }));
		expect(await screen.findByText('What ruined the party? _', { exact: false })).toBeInTheDocument();
		expect(screen.queryByRole('timer')).toBeNull();
	});
});

describe("PlayerSelectionScreen Time's Up notice", () => {
	const card = (id: number, pID: number) => ({ cardType: 'A' as const, id, text: `#${id}`, owner: { pID } });
	const fourPlayers = [0, 1, 2, 3].map(pID => ({ name: `P${pID}`, score: 0, pID }));
	const pick2 = { cardType: 'Q' as const, id: 7, text: '_ and _', numAnswers: 2 };

	const runOut = async (otherPlayerCards: RoundInterface['otherPlayerCards'], rules: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules> = {}) => {
		const gameConfig = { ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules } };
		const playing = (timeLeft: number) => round({ QCard: pick2, playerScores: fourPlayers, timeLeft, otherPlayerCards, gameConfig });
		mountScreen();
		await broadcast(playing(0));
		await screen.findByText('_ and _', { exact: false });
		vi.useFakeTimers();
		try {
			act(() => roundCallback?.(playing(2)));
			act(() => { vi.advanceTimersByTime(2000); });
			return screen.queryByText(/players submitted cards/)?.textContent?.trim() ?? null;
		} finally {
			vi.useRealTimers();
		}
	};

	it('counts a Pick 2 pair as one answer, so a missing player still shows', async () => {
		// Three cards, but only two of the three players answered.
		expect(await runOut([card(10, 1), card(11, 1), card(20, 2)])).toBe('Only 2 of 3 players submitted cards');
	});

	it('shows nothing once every player has answered', async () => {
		expect(await runOut([card(10, 1), card(11, 1), card(20, 2), card(21, 2), card(30, 3), card(31, 3)])).toBeNull();
	});

	it('says nobody answered when no cards came in', async () => {
		expect(await runOut([])).toBe('Only 0 of 3 players submitted cards');
	});

	it.each(['godIsDead', 'survivalOfTheFittest'] as const)('counts every player when %s means there is no judge', async (rule) => {
		const threeOfFour = [card(10, 1), card(11, 1), card(20, 2), card(21, 2), card(30, 3), card(31, 3)];
		expect(await runOut(threeOfFour, { [rule]: true })).toBe('Only 3 of 4 players submitted cards');
	});
});

describe('Serious Business ranking', () => {
	const answer = (id: number, pID: number, text: string) => ({ cardType: 'A' as const, id, text, owner: { name: `P${pID}`, pID } });
	const played = [answer(11, 1, 'Ants'), answer(12, 2, 'Bees'), answer(13, 3, 'Cats'), answer(14, 4, 'Dogs')];
	const seriousRules = { ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, seriousBusiness: true } };
	const judging = (overrides: Partial<RoundInterface> = {}) => round({
		gameConfig: seriousRules,
		roundState: 'judge-selecting',
		roundRole: 'judge',
		otherPlayerCards: played,
		...overrides,
	});

	beforeEach(() => {
		roundCallback = undefined;
		judgeRankCards.mockClear();
	});

	it('ranks three answers, or every answer when fewer were played', () => {
		expect(answersToRank(played)).toBe(3);
		expect(answersToRank(played.slice(0, 2))).toBe(2);
		expect(answersToRank([])).toBe(0);
		// A Pick 2 pair is one answer.
		expect(answersToRank([answer(1, 1, 'a'), answer(2, 1, 'b'), answer(3, 2, 'c')])).toBe(2);
	});

	it('adds answers in order, takes a tapped one back out, and stops at the limit', () => {
		let ranking = toggleRanking([], 12, played);
		ranking = toggleRanking(ranking, 11, played);
		ranking = toggleRanking(ranking, 14, played);
		expect(ranking).toEqual([12, 11, 14]);
		expect(toggleRanking(ranking, 13, played)).toEqual([12, 11, 14]);
		expect(toggleRanking(ranking, 11, played)).toEqual([12, 14]);
	});

	it('treats either card of a Pick 2 pair as the same answer', () => {
		const pairs = [answer(1, 1, 'a'), answer(2, 1, 'b'), answer(3, 2, 'c'), answer(4, 2, 'd')];
		expect(toggleRanking([1], 2, pairs)).toEqual([]);
	});

	it('works with answers as sent while undecided: no names, a stand-in id per answer', () => {
		const anon = (id: number, standIn: number) => ({ cardType: 'A' as const, id, text: `#${id}`, owner: { pID: standIn } });
		const pairs = [anon(40, 40), anon(52, 40), anon(17, 17), anon(23, 17), anon(31, 31), anon(60, 31)];
		expect(answersToRank(pairs)).toBe(3);
		expect(toggleRanking([40], 52, pairs)).toEqual([]);
		expect(toggleRanking([40], 23, pairs)).toEqual([40, 23]);
	});

	it('lets the judge rank by tapping, then locks the ranking in', async () => {
		mountScreen();
		await broadcast(judging());
		expect(await screen.findByText(/your top 3, best first/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Lock in ranking' })).toBeNull();

		await userEvent.click(await screen.findByText('Cats'));
		await userEvent.click(screen.getByText('Ants'));
		expect(screen.getByText('Ranked: 2 / 3')).toBeInTheDocument();
		expect(screen.getByText('1ST')).toBeInTheDocument();
		expect(screen.getByText('2ND')).toBeInTheDocument();

		// Tapping a ranked answer again takes it out.
		await userEvent.click(screen.getByText('Cats'));
		expect(screen.getByText('Ranked: 1 / 3')).toBeInTheDocument();

		await userEvent.click(screen.getByText('Dogs'));
		await userEvent.click(screen.getByText('Bees'));
		await userEvent.click(screen.getByRole('button', { name: 'Lock in ranking' }));
		expect(judgeRankCards).toHaveBeenCalledWith('qaround1', [11, 14, 12]);
	});

	it('drops picks from an earlier round when judging jumps straight to the next one', async () => {
		mountScreen();
		await broadcast(judging());
		await userEvent.click(await screen.findByText('Ants'));
		await userEvent.click(screen.getByText('Bees'));
		await userEvent.click(screen.getByText('Cats'));
		expect(screen.getByText('Ranked: 3 / 3')).toBeInTheDocument();

		// A reconnect lands on round 2's judging without passing through the winner screen.
		const next = [answer(21, 1, 'Eels'), answer(22, 2, 'Fish'), answer(23, 3, 'Goats')];
		await broadcast(judging({ roundNum: 2, otherPlayerCards: next }));
		expect(await screen.findByText('Ranked: 0 / 3')).toBeInTheDocument();
		await userEvent.click(screen.getByText('Goats'));
		await userEvent.click(screen.getByText('Eels'));
		await userEvent.click(screen.getByText('Fish'));
		await userEvent.click(screen.getByRole('button', { name: 'Lock in ranking' }));
		expect(judgeRankCards).toHaveBeenCalledWith('qaround1', [23, 21, 22]);
	});

	it('starts over when the next round deals a card that was ranked last round', async () => {
		mountScreen();
		await broadcast(judging());
		await userEvent.click(await screen.findByText('Ants'));
		expect(screen.getByText('Ranked: 1 / 3')).toBeInTheDocument();

		// Card 11 went back in the deck and was played again in round 2, by someone else.
		const next = [answer(11, 3, 'Ants'), answer(22, 2, 'Fish'), answer(23, 4, 'Goats')];
		await broadcast(judging({ roundNum: 2, otherPlayerCards: next }));
		expect(await screen.findByText('Ranked: 0 / 3')).toBeInTheDocument();
		expect(screen.queryByText('1ST')).toBeNull();
	});

	it('keeps picks when the same round is sent again', async () => {
		mountScreen();
		await broadcast(judging());
		await userEvent.click(await screen.findByText('Ants'));
		await broadcast(judging());
		expect(await screen.findByText('Ranked: 1 / 3')).toBeInTheDocument();
	});

	it('tells the other players the judge is ranking, without the ranking controls', async () => {
		mountScreen();
		await broadcast(judging({ roundRole: 'player' }));
		expect(await screen.findByText('Bob is ranking the top answers')).toBeInTheDocument();
		expect(screen.queryByText(/Ranked:/)).toBeNull();
	});

	it('shows the whole ranking with points once the round is decided', async () => {
		mountScreen();
		await broadcast(round({
			gameConfig: seriousRules,
			roundState: 'viewing-winner',
			winner: 'P3',
			rankings: [
				{ name: 'P3', points: 3, cards: [played[2]] },
				{ name: 'P1', points: 2, cards: [played[0]] },
				{ name: 'P4', points: 1, cards: [played[3]] },
			],
		}));
		const list = await screen.findByRole('list', { name: 'Ranking' });
		expect(list).toHaveTextContent('1STP3 Cats+3');
		expect(list).toHaveTextContent('2NDP1 Ants+2');
		expect(list).toHaveTextContent('3RDP4 Dogs+1');
		// Answers wrap rather than truncate (DESIGN.md "Long text").
		expect(list.querySelector('.truncate')).toBeNull();
	});

	it('shows ranked answers as text, never markup', async () => {
		mountScreen();
		await broadcast(round({
			gameConfig: seriousRules,
			roundState: 'viewing-winner',
			rankings: [
				{ name: '<b>P1</b>', points: 3, cards: [answer(1, 1, '<img src=x onerror=alert(1)>Boo&trade;')] },
				{ name: 'P2', points: 2, cards: [answer(2, 2, 'Fine')] },
			],
		}));
		const list = await screen.findByRole('list', { name: 'Ranking' });
		expect(list).toHaveTextContent('<b>P1</b>');
		expect(list).toHaveTextContent('Boo™');
		expect(list.querySelector('img, b')).toBeNull();
	});
});

describe('removing a player mid-game', () => {
	const scores = [{ name: 'Alice', score: 1, pID: 0 }, { name: 'Bob', score: 2, pID: 1 }, { name: 'Cath', score: 0, pID: 2 }, { name: 'Dan', score: 0, pID: 3 }];
	const hosting = (overrides: Partial<RoundInterface> = {}) => round({ isHost: true, currentPlayerID: 0, playerScores: scores, ...overrides });
	const openScores = async (state: RoundInterface) => {
		mountScreen();
		await broadcast(state);
		await userEvent.click((await screen.findAllByText('Alice'))[0]);
		expect(await screen.findByText('Scores')).toBeInTheDocument();
	};

	beforeEach(() => {
		roundCallback = undefined;
		removePlayer.mockClear();
	});

	it('lets the host remove someone from the scoreboard, after confirming', async () => {
		await openScores(hosting());
		expect(screen.queryByRole('button', { name: 'Remove Alice' })).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
		expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(/The game goes on without them/);
		expect(removePlayer).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Remove them' }));
		expect(removePlayer).toHaveBeenCalledWith(expect.any(String), 1, expect.any(Function));

		act(() => removePlayer.mock.calls[0][2]('Try again in a few seconds.'));
		expect(screen.getByRole('alert')).toHaveTextContent('Try again in a few seconds.');
	});

	it('warns that a three-player game goes back to the lobby', async () => {
		await openScores(hosting({ playerScores: scores.slice(0, 3) }));
		await userEvent.click(screen.getByRole('button', { name: 'Remove Cath' }));
		expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(/goes back to the lobby/);
	});

	it('closes the confirmation when hosting passes to someone else', async () => {
		await openScores(hosting());
		await userEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
		await broadcast(hosting({ isHost: false }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it.each<[string, Partial<RoundInterface>]>([
		['players who aren\'t the host', { isHost: false }],
		['the host once the game is over', { roundState: 'viewing-winner', gameWinners: ['Bob'] }],
	])('shows no Remove buttons to %s', async (_who, overrides) => {
		await openScores(hosting(overrides));
		expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
	});

	it('shows who was removed, then uncovers the prompt, even if the round refetches', async () => {
		mountScreen();
		await broadcast(hosting());
		await screen.findAllByText('Alice');
		vi.useFakeTimers();
		try {
			const notice = 'Bob was removed by the host.';
			act(() => roundCallback?.(hosting({ notice })));
			expect(screen.getByText(notice)).toBeInTheDocument();
			act(() => { vi.advanceTimersByTime(NOTICE_MS); });
			expect(screen.queryByText(notice)).toBeNull();
			act(() => roundCallback?.(hosting({ notice })));
			expect(screen.queryByText(notice)).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('answer order while deciding', () => {
	const answer = (pID: number, id: number, text: string) => ({ cardType: 'A' as const, id, text, owner: { name: `Player ${pID}`, pID } });
	// Played in seat order, which is also how the answers used to be shown.
	const played = [answer(1, 40, 'Seat one'), answer(2, 12, 'Seat two'), answer(2, 90, 'Seat two again'), answer(3, 25, 'Seat three')];
	const shown = async () => (await screen.findAllByText(/^Seat /)).map(el => el.textContent);

	it.each(['judge-selecting', 'elimination-voting'] as const)('does not follow the seats in %s, and keeps each answer together', async (roundState) => {
		mountScreen();
		await broadcast(round({ roundState, roundRole: 'judge', otherPlayerCards: played }));
		expect(await shown()).toEqual(['Seat two', 'Seat two again', 'Seat three', 'Seat one']);
	});

	it('is the same for everyone, whatever order the answers arrive in', async () => {
		mountScreen();
		await broadcast(round({ roundState: 'judge-selecting', otherPlayerCards: [played[3], played[0], played[1], played[2]] }));
		expect(await shown()).toEqual(['Seat two', 'Seat two again', 'Seat three', 'Seat one']);
	});
});

describe('PlayerSelectionScreen directions', () => {
	const touchWindow = window as unknown as Record<string, unknown>;
	const rules = (on: Partial<typeof DEFAULT_GAME_CONFIG.enabledRules>) => ({ ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...on } });
	const pick2 = { cardType: 'Q' as const, id: 8, text: '_ and _', numAnswers: 2 };
	const cases: [string, Partial<RoundInterface>, string, string][] = [
		['picking one', {}, 'Tap a Card', 'Choose one Card'],
		['picking two', { QCard: pick2 }, 'Tap 2 Cards', 'Pick 2 Cards'],
		['judging', { roundState: 'judge-selecting', roundRole: 'judge' }, 'Tap your favorite card', 'Choose your favorite card'],
		['picking in God is Dead', { gameConfig: rules({ godIsDead: true }), roundJudge: null }, 'Tap a Card', 'Choose one Card'],
		['voting in God is Dead', { gameConfig: rules({ godIsDead: true }), roundJudge: null, roundState: 'judge-selecting' }, 'Tap the winning card to vote', 'Click the winning card to vote'],
		['picking in Survival', { gameConfig: rules({ survivalOfTheFittest: true }), roundJudge: null }, 'Tap a Card. Then everyone votes cards out.', 'Choose one Card. Then everyone votes cards out.'],
	];

	afterEach(() => { delete touchWindow.ontouchstart; });

	it.each(cases)('%s: says tap on a touch screen', async (_name, state, touch) => {
		touchWindow.ontouchstart = null;
		mountScreen();
		await broadcast(round(state));
		expect(await screen.findByText(touch)).toBeInTheDocument();
	});

	it.each(cases)('%s: keeps the mouse wording elsewhere', async (_name, state, _touch, mouse) => {
		mountScreen();
		await broadcast(round(state));
		expect(await screen.findByText(mouse)).toBeInTheDocument();
	});
});
