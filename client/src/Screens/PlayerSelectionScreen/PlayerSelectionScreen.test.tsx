import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
	playCard: vi.fn(),
	rebootHand: (...args: unknown[]) => rebootHand(...args),
	restartGame: (...args: unknown[]) => restartGame(...args),
	onResync: (handler: () => void) => { resyncHandler = handler; return () => { resyncHandler = undefined; }; },
	requestPlayerRoundState: (...args: unknown[]) => requestPlayerRoundState(...args),
}));

const { default: PlayerSelectionScreen, gameOverHeadline } = await import('./PlayerSelectionScreen');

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
