import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FishEvent, FishState } from '@/types';

let push: ((state: FishState | null) => void) | undefined;
let refuse: ((message: string) => void) | undefined;
const stop = vi.fn();
const api = { fishAsk: vi.fn(), restartGame: vi.fn(), removePlayer: vi.fn(), leaveParty: vi.fn() };
vi.mock('@/api', () => ({
	watchFish: (_code: string, cb: (state: FishState | null) => void) => { push = cb; return stop; },
	onServerError: (cb: (message: string) => void) => { refuse = cb; return () => { refuse = undefined; }; },
	fishAsk: (...args: unknown[]) => api.fishAsk(...args),
	restartGame: (...args: unknown[]) => api.restartGame(...args),
	removePlayer: (...args: unknown[]) => api.removePlayer(...args),
	leaveParty: (...args: unknown[]) => api.leaveParty(...args),
}));

const { default: FishScreen } = await import('./FishScreen');

const alice = { pID: 0, name: 'Alice', cardCount: 4, books: [], inRound: true };
const bob = { pID: 1, name: 'Bob', cardCount: 5, books: ['K'], inRound: true };
const cat = { pID: 2, name: 'Cat', cardCount: 1, books: [], inRound: true };

const state = (overrides: Partial<FishState> = {}): FishState => ({
	gameNum: 1,
	moveNum: 14,
	me: 0,
	hand: ['HA', 'S7', 'CT', 'H7'],
	players: [alice, bob, cat],
	turn: 0,
	pondCount: 31,
	log: [],
	timeLeft: 60,
	winners: null,
	hostName: 'Alice',
	isHost: true,
	...overrides,
});
const event = (overrides: Partial<FishEvent> = {}): FishEvent => ({ asker: 1, target: 2, rank: '7', got: 0, lucky: false, turn: 3, ...overrides });

const show = (next: FishState | null) => act(() => push?.(next));
const open = (first: FishState | null = state()) => {
	const view = render(
		<MemoryRouter initialEntries={['/fish/abc234']}>
			<Routes>
				<Route path="/fish/:partyCode" element={<FishScreen />} />
				<Route path="/join/:partyCode" element={<p>In the lobby</p>} />
			</Routes>
		</MemoryRouter>,
	);
	show(first);
	return view;
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const handCards = () => within(screen.getByRole('list', { name: 'Your cards' })).getAllByRole('button');

describe('FishScreen', () => {
	const scrolledTo: (string | null | undefined)[] = [];
	beforeEach(() => {
		vi.clearAllMocks();
		scrolledTo.length = 0;
		Element.prototype.scrollIntoView = function () { scrolledTo.push(this.querySelector('button')?.getAttribute('aria-label')); };
	});

	it('says it is dealing until the first reply, and leaves the party when closed', () => {
		const { unmount } = render(<MemoryRouter initialEntries={['/fish/abc234']}><Routes><Route path="/fish/:partyCode" element={<FishScreen />} /></Routes></MemoryRouter>);
		expect(screen.getByText('Getting your cards…')).toBeInTheDocument();
		unmount();
		expect(stop).toHaveBeenCalled();
		expect(api.leaveParty).toHaveBeenCalledWith('abc234');
	});

	it('goes to the lobby when there is no game for this player', () => {
		open(null);
		expect(screen.getByText('In the lobby')).toBeInTheDocument();
	});

	it('sorts the hand by rank, with aces high', () => {
		open();
		expect(handCards().map(card => card.getAttribute('aria-label'))).toEqual(['7 of hearts', '7 of spades', '10 of clubs', 'ace of hearts']);
	});

	describe('on your turn', () => {
		it('asks the chosen player for the chosen rank, sending the state it was chosen on', async () => {
			open();
			expect(screen.getByText('Your turn. Pick a card to ask for.')).toBeInTheDocument();
			expect(button('Ask for cards')).toBeDisabled();
			await userEvent.click(button('7 of spades'));
			expect(button('7 of hearts')).toHaveAttribute('aria-pressed', 'true'); // the whole rank lifts
			expect(button('10 of clubs')).toHaveAttribute('aria-pressed', 'false');
			expect(screen.getByText('Now pick who to ask.')).toBeInTheDocument();
			expect(button('Ask for 7s')).toBeDisabled();
			await userEvent.click(button(/^Bob/));
			expect(button(/^Bob/)).toHaveAttribute('aria-pressed', 'true');
			await userEvent.click(button('Ask Bob for 7s'));
			expect(api.fishAsk).toHaveBeenCalledWith('abc234', 14, { target: 1, rank: '7' });
		});

		it('works with the player picked first', async () => {
			open();
			await userEvent.click(button(/^Cat/));
			await userEvent.click(button('10 of clubs'));
			await userEvent.click(button('Ask Cat for 10s'));
			expect(api.fishAsk).toHaveBeenCalledWith('abc234', 14, { target: 2, rank: 'T' });
		});

		it.each([['two are playing', [alice, bob]], ['nobody else has cards', [alice, bob, { ...cat, cardCount: 0 }]]])('picks the only player there is to ask when %s', async (_label, players) => {
			open(state({ players }));
			await userEvent.click(button('ace of hearts'));
			expect(button('Ask Bob for aces')).toBeEnabled();
		});

		it('doesn\'t offer players who have no cards', () => {
			open(state({ players: [alice, bob, cat, { ...cat, pID: 3, name: 'Dee', cardCount: 0 }, { ...cat, pID: 4, name: 'Eve', cardCount: 0, inRound: false }] }));
			expect(button(/^Dee/)).toBeDisabled();
			expect(button(/^Eve/)).toBeDisabled();
			expect(button(/^Eve/)).toHaveTextContent('next game');
		});

		it('unpicks a card on a second tap', async () => {
			open();
			await userEvent.click(button('7 of spades'));
			await userEvent.click(button('7 of hearts'));
			expect(button('7 of spades')).toHaveAttribute('aria-pressed', 'false');
		});

		// Or a second tap on the button would ask for cards they've just handed over.
		it('starts the choice again after every ask', async () => {
			open();
			await userEvent.click(button('7 of spades'));
			await userEvent.click(button(/^Bob/));
			show(state({ moveNum: 15 }));
			expect(button('Ask for cards')).toBeDisabled();
			expect(button('7 of spades')).toHaveAttribute('aria-pressed', 'false');
		});

		it('keeps the choice when only someone joining changed the state', async () => {
			open();
			await userEvent.click(button('7 of spades'));
			await userEvent.click(button(/^Bob/));
			show(state({ players: [alice, bob, cat, { ...cat, pID: 3, name: 'Dee' }] }));
			expect(button('Ask Bob for 7s')).toBeEnabled();
		});
	});

	describe('while waiting', () => {
		it('offers nothing to press', async () => {
			open(state({ turn: 1 }));
			expect(screen.getByText('Waiting for Bob to ask.')).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: /^Bob/ })).toBeNull();
			await userEvent.click(button('7 of spades'));
			expect(button('7 of spades')).toHaveAttribute('aria-pressed', 'false');
			expect(screen.queryByRole('button', { name: /^Ask/ })).toBeNull(); // room for what's happening
		});

		it.each([
			['a late player', { players: [{ ...alice, cardCount: 0, inRound: false }, bob, cat] }, 'You\'re in from the next game. Waiting for Bob to ask.'],
			['an empty hand', {}, 'You\'ll draw a card on your turn. Waiting for Bob to ask.'],
			['an empty hand and pond', { pondCount: 0 }, 'You\'re out of cards. Waiting for Bob to ask.'],
		])('explains %s', (_label, overrides, line) => {
			open(state({ turn: 1, hand: [], ...overrides }));
			expect(screen.getByText(line)).toBeInTheDocument();
		});
	});

	describe('what just happened', () => {
		it.each<[string, Partial<FishEvent>, string, string]>([
			['a miss', {}, 'Go fish!', 'Bob asked Cat for 7s.'],
			['a hit', { got: 2 }, '2 for Bob!', 'Bob asked Cat for 7s and got 2.'],
			['a lucky draw', { lucky: true, rank: 'A' }, 'Lucky catch!', 'Bob asked Cat for aces, went fishing and drew one.'],
			['a book', { got: 1, book: '7' }, '1 for Bob!', 'Bob asked Cat for 7s and got 1. New book: 7s.'],
			['your own ask', { asker: 0, target: 1, got: 1, rank: '6' }, '1 for you!', 'You asked Bob for 6s and got 1.'],
			['being asked', { target: 0, rank: 'Q' }, 'Go fish!', 'Bob asked you for queens.'],
		])('says so for %s', (_label, overrides, headline, sentence) => {
			open(state({ log: [event(overrides)] }));
			expect(screen.getByText(headline)).toBeInTheDocument();
			expect(screen.getByText(sentence)).toBeInTheDocument();
		});

		it('lists the asks since your last turn, newest first', () => {
			open(state({ log: [event({ rank: '2' }), event({ rank: '3', turn: 4 }), event({ rank: '4', turn: 5 })] }));
			const missed = within(screen.getByRole('list', { name: 'Earlier asks' })).getAllByRole('listitem');
			expect(missed.map(item => item.textContent)).toEqual(['Bob asked Cat for 3s. Go fish!', 'Bob asked Cat for 2s. Go fish!']);
		});

		it('names the card you drew and brings it into view', () => {
			open(state({ drew: 'S7' }));
			expect(screen.getByText('You drew the 7 of spades.')).toBeInTheDocument();
			expect(scrolledTo).toEqual(['7 of spades']);
			show(state({ moveNum: 15, turn: 1, drew: 'S7' })); // someone else's ask: leave the hand where it is
			expect(scrolledTo).toEqual(['7 of spades']);
			show(state({ moveNum: 16, drew: 'CT' }));
			expect(scrolledTo).toEqual(['7 of spades', '10 of clubs']);
		});
	});

	it('shows everyone\'s books, and what is left in the pond', () => {
		open(state({ players: [{ ...alice, books: ['2', 'T'] }, bob, cat] }));
		expect(screen.getByText('Your books: 2s, 10s')).toBeInTheDocument();
		expect(button(/^Bob/)).toHaveTextContent('Books: kings');
		expect(button(/^Cat/)).toHaveTextContent('1 card');
		expect(screen.getByText('31 cards in the pond')).toBeInTheDocument();
		show(state({ pondCount: 0 }));
		expect(screen.getByText('The pond is empty')).toBeInTheDocument();
	});

	it('shows notices, and a refusal until the next update', () => {
		open(state({ notice: 'Bob ran out of time.' }));
		expect(screen.getByText('Bob ran out of time.')).toBeInTheDocument();
		act(() => refuse?.('That player has no cards'));
		expect(screen.getByRole('alert')).toHaveTextContent('That player has no cards');
		show(state({ moveNum: 15 }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows names as plain text', () => {
		const { container } = open(state({ turn: 1, log: [event()], players: [alice, { ...bob, name: '<img src=x>' }, cat] }));
		expect(screen.getByText('Waiting for <img src=x> to ask.')).toBeInTheDocument();
		expect(container.querySelector('img')).toBeNull();
	});

	describe('when the game is over', () => {
		const over = (overrides: Partial<FishState> = {}) => state({ winners: [1], hand: [], timeLeft: 0, pondCount: 0, players: [{ ...alice, books: ['2', '3'] }, { ...bob, books: ['4', '5', 'K'] }, cat], ...overrides });

		it.each([
			['someone else', [1], 'Bob wins!'],
			['you', [0], 'You win!'],
			['a tie', [0, 1, 2], 'You, Bob, and Cat tie!'],
		])('names the winner: %s', (_label, winners, headline) => {
			open(over({ winners }));
			expect(screen.getByRole('heading', { name: headline })).toBeInTheDocument();
			const scores = within(screen.getByRole('list', { name: 'Books' })).getAllByRole('listitem');
			expect(scores[0]).toHaveTextContent('Bob4s, 5s, kings3');
			expect(screen.queryByRole('list', { name: 'Your cards' })).toBeNull();
		});

		it('gives the host a rematch, and shows why one was refused', async () => {
			open(over());
			await userEvent.click(button('Play again'));
			expect(api.restartGame).toHaveBeenCalledWith('abc234', expect.any(Function));
			act(() => api.restartGame.mock.calls[0][1]('A new game needs at least 2 players'));
			expect(screen.getByRole('alert')).toHaveTextContent('A new game needs at least 2 players');
		});

		it('tells everyone else who can start the rematch', () => {
			open(over({ isHost: false, hostName: 'Bob' }));
			expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
			expect(screen.getByText('Waiting for Bob to start another game.')).toBeInTheDocument();
		});
	});

	describe('removing a player', () => {
		const openScores = () => userEvent.click(screen.getByTitle('Click to view scoreboard'));

		it.each([['ends the game', [alice, bob], 'fewer than 2 players'], ['doesn\'t', [alice, bob, cat], 'go back in the pond']])('asks the host first, and says when it %s', async (_label, players, message) => {
			open(state({ players }));
			await openScores();
			await userEvent.click(button('Remove Bob'));
			const dialog = screen.getByRole('alertdialog');
			expect(dialog).toHaveTextContent(message);
			await userEvent.click(within(dialog).getByRole('button', { name: 'Remove them' }));
			expect(api.removePlayer).toHaveBeenCalledWith('abc234', 1, expect.any(Function));
		});

		it.each([['a player who isn\'t the host', { isHost: false }], ['anyone once the game is over', { winners: [1] }]])('is not offered to %s', async (_label, overrides) => {
			open(state(overrides));
			await openScores();
			expect(screen.queryByRole('button', { name: 'Remove Bob' })).toBeNull();
		});
	});
});
