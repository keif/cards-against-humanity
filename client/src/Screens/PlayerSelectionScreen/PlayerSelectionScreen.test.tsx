import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG } from '@/types';
import type { RoundInterface } from './PlayerSelectionScreen';

// Capture the round-state callback so tests can replay server broadcasts.
let roundCallback: ((state: RoundInterface | null) => void) | undefined;
const rebootHand = vi.fn();

vi.mock('@/api', () => ({
	getPlayerRoundState: (_code: string, cb: (state: RoundInterface | null) => void) => { roundCallback = cb; },
	newGameState: vi.fn(),
	onCardDiscarded: vi.fn(),
	offCardDiscarded: vi.fn(),
	discardCard: vi.fn(),
	endGameWithHaiku: vi.fn(),
	endRound: vi.fn(),
	judgeSelectCard: vi.fn(),
	playCard: vi.fn(),
	rebootHand: (...args: unknown[]) => rebootHand(...args),
}));

const { default: PlayerSelectionScreen } = await import('./PlayerSelectionScreen');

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
