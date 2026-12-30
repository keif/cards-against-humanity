import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, PublicGameState, PublicRoundState } from '@/types';

let push: ((state: PublicGameState) => void) | undefined;
const stop = vi.fn();
const watchParty = vi.fn((_code: string, cb: (state: PublicGameState) => void) => { push = cb; return stop; });
vi.mock('@/api', () => ({ watchParty: (code: string, cb: (state: PublicGameState) => void) => watchParty(code, cb) }));

const { default: TvScreen } = await import('./TvScreen');

const renderTv = (code = 'abc234') => render(
	<MemoryRouter initialEntries={[`/tv/${code}`]}>
		<Routes><Route path="/tv/:partyCode" element={<TvScreen />} /></Routes>
	</MemoryRouter>,
);

const lobby = (overrides: Partial<PublicGameState> = {}): PublicGameState =>
	({ exists: true, players: [], hostName: null, started: false, round: null, ...overrides });

const round = (overrides: Partial<PublicRoundState> = {}): PublicGameState => lobby({
	players: ['Alice', 'Bob', 'Cat'],
	started: true,
	round: {
		roundState: 'player-selecting',
		roundNum: 2,
		gameNum: 1,
		QCard: { id: 7, text: 'What ended my last relationship? _', numAnswers: 1 },
		judgeName: 'Alice',
		answers: [],
		answersExpected: 2,
		timeLeft: 0,
		enabledRules: DEFAULT_GAME_CONFIG.enabledRules,
		winningScore: 10,
		gameWinners: null,
		hostName: 'Alice',
		playerScores: [{ name: 'Alice', score: 1, pID: 0 }, { name: 'Bob', score: 3, pID: 1 }, { name: 'Cat', score: 0, pID: 2 }],
		...overrides,
	},
});

const show = (state: PublicGameState) => act(() => push?.(state));

describe('TvScreen', () => {
	beforeEach(() => { push = undefined; watchParty.mockClear(); stop.mockClear(); });

	it('watches the party in the address, and stops when closed', () => {
		const { unmount } = renderTv('abc234');
		expect(watchParty).toHaveBeenCalledWith('abc234', expect.any(Function));
		expect(screen.getByText('Finding the party…')).toBeInTheDocument();
		unmount();
		expect(stop).toHaveBeenCalled();
	});

	it.each([
		['crazyEights', 'Crazy Eights', false], ['crazyEights', 'Crazy Eights', true], ['goFish', 'Go Fish', false], ['goFish', 'Go Fish', true],
	] as const)('says %s has no TV view (%s, started: %s)', (game, name, started) => {
		renderTv();
		show(lobby({ game, players: ['Alice', 'Bob'], started }));
		expect(screen.getByText(`This party is playing ${name}, which has no TV view yet.`)).toBeInTheDocument();
		expect(screen.queryByText(/at least 3/)).toBeNull();
	});

	it('says when there is no party with that code', () => {
		renderTv('nope22');
		show(lobby({ exists: false }));
		expect(screen.getByRole('alert')).toHaveTextContent('No party with the code nope22.');
	});

	it('shows the code, who has joined and how many more are needed in the lobby', () => {
		renderTv('abc234');
		show(lobby({ players: ['Alice', 'Bob'] }));
		expect(screen.getByLabelText('Party code a b c 2 3 4')).toHaveTextContent('abc234');
		expect(screen.getByText('2 joined')).toBeInTheDocument();
		expect(screen.getByText('Bob')).toBeInTheDocument();
		expect(screen.getByText('Waiting for 1 more player. You need at least 3 to play.')).toBeInTheDocument();

		show(lobby({ players: ['Alice', 'Bob', 'Cat'], hostName: 'Alice' }));
		expect(screen.getByText('Alice can start the game.')).toBeInTheDocument();
	});

	it('shows the prompt, the judge and how many answers are in while players pick', () => {
		renderTv();
		show(round({ answers: [{ owner: { pID: 1 } }] }));
		expect(screen.getByText('Round 2')).toBeInTheDocument();
		expect(screen.getByText(/What ended my last relationship\? _{10}/)).toBeInTheDocument();
		expect(screen.getByText('Alice is judging.')).toBeInTheDocument();
		expect(screen.getByLabelText('1 of 2 answers in')).toBeInTheDocument();
	});

	it('says everyone votes when there is no judge', () => {
		renderTv();
		show(round({ judgeName: null, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, godIsDead: true } }));
		expect(screen.getByText('Everyone plays, then everyone votes.')).toBeInTheDocument();
	});

	it('shows every answer, a Pick 2 together on one card, while the judge picks', () => {
		renderTv();
		show(round({
			roundState: 'judge-selecting',
			QCard: { id: 8, text: '_ + _ = love', numAnswers: 2 },
			answers: [
				{ id: 11, text: 'A sad clown', owner: { pID: 11 } },
				{ id: 30, text: 'Glitter', owner: { pID: 11 } },
				{ id: 12, text: 'Tax fraud', owner: { pID: 12 } },
				{ id: 40, text: 'My mom', owner: { pID: 12 } },
			],
		}));
		expect(screen.getByText('Alice is picking a winner.')).toBeInTheDocument();
		expect(screen.getByText('PICK 2')).toBeInTheDocument();
		const first = screen.getByLabelText('Answer 1');
		expect(first).toHaveTextContent('A sad clown');
		expect(first).toHaveTextContent('Glitter');
		expect(screen.getByLabelText('Answer 2')).toHaveTextContent('Tax fraud');
	});

	it('numbers answers in the same order phones show them', () => {
		renderTv();
		// Server order is by lowest card ID (11 before 20); phones order by first card (20 before 30).
		show(round({
			roundState: 'judge-selecting',
			QCard: { id: 8, text: '_ + _ = love', numAnswers: 2 },
			answers: [
				{ id: 30, text: 'Glitter', owner: { pID: 11 } },
				{ id: 11, text: 'A sad clown', owner: { pID: 11 } },
				{ id: 20, text: 'Tax fraud', owner: { pID: 20 } },
				{ id: 40, text: 'My mom', owner: { pID: 20 } },
			],
		}));
		expect(screen.getByLabelText('Answer 1')).toHaveTextContent('Tax fraud');
		expect(screen.getByLabelText('Answer 2')).toHaveTextContent('Glitter');
	});

	it('steps answer text down to fit after the window is resized', () => {
		renderTv();
		show(round({ roundState: 'judge-selecting', answers: [{ id: 1, text: 'A sad clown', owner: { pID: 1 } }] }));
		const card = () => screen.getByLabelText('Answer 1').firstElementChild!;
		expect(card().className).toContain('text-[clamp(20px,1.9vw,40px)]');
		// The window gets shorter: the answers now run off the bottom.
		const tall = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: window.innerHeight + 500 } as DOMRect);
		act(() => { window.dispatchEvent(new Event('resize')); });
		expect(card().className).toContain('text-[clamp(15px,1.25vw,26px)]'); // stepped down MAX_SHRINK times
		tall.mockRestore();
	});

	it('marks answers voted out in Survival of the Fittest', () => {
		renderTv();
		show(round({
			roundState: 'elimination-voting',
			judgeName: null,
			eliminationRound: 2,
			eliminatedCards: [12],
			answers: [{ id: 11, text: 'A sad clown', owner: { pID: 11 } }, { id: 12, text: 'Tax fraud', owner: { pID: 12 } }],
		}));
		expect(screen.getByText('Vote out the worst answer, round 2.')).toBeInTheDocument();
		expect(screen.getByLabelText('Answer 2, voted out')).toHaveTextContent('OUT');
		expect(screen.getByLabelText('Answer 1')).not.toHaveTextContent('OUT');
	});

	it('shows card text as text, never as markup', () => {
		renderTv();
		show(round({ roundState: 'judge-selecting', answers: [{ id: 1, text: '<img src=x onerror="alert(1)">Bees &amp; honey', owner: { pID: 1 } }] }));
		expect(document.querySelector('img')).toBeNull();
		expect(screen.getByLabelText('Answer 1')).toHaveTextContent('Bees & honey');
	});

	it('shows the winner and the scores', () => {
		renderTv();
		show(round({ roundState: 'viewing-winner', winner: 'Bob', winningCards: [{ id: 11, text: 'A sad clown', owner: { pID: 1, name: 'Bob' } }] }));
		expect(screen.getByText('WINNER')).toBeInTheDocument();
		expect(screen.getByText('A sad clown')).toBeInTheDocument();
		expect(screen.getByText('Bob wins the round.')).toBeInTheDocument();
		expect(screen.getByText('first to 10')).toBeInTheDocument();
		const scores = screen.getAllByRole('listitem').map(li => li.textContent);
		expect(scores).toEqual(['Bob3', 'Alice1', 'Cat0']);
	});

	it('shows no winning card or stamp when nobody won the round', () => {
		renderTv();
		show(round({ roundState: 'viewing-winner', winningCards: null }));
		expect(screen.getByText('Nobody won this round.')).toBeInTheDocument();
		expect(screen.queryByText('WINNER')).toBeNull();
	});

	it('shows who won the game and who can start another', () => {
		renderTv();
		show(round({ roundState: 'viewing-winner', winner: 'Bob', winningCards: [], gameWinners: ['Bob', 'Cat'], hostName: 'Alice' }));
		expect(screen.getByText('Bob and Cat tie!')).toBeInTheDocument();
		expect(screen.getByText('Alice can start a new game.')).toBeInTheDocument();
	});

	it('shows a round notice with a label, not just color', () => {
		renderTv();
		show(round({ notice: 'Dana left, so this round was skipped.' }));
		expect(screen.getByRole('status')).toHaveTextContent('HEADS UPDana left, so this round was skipped.');
	});
});
