import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CARD_RULES, EightsState } from '@/types';

let push: ((state: EightsState | null) => void) | undefined;
let refuse: ((message: string) => void) | undefined;
const stop = vi.fn();
const api = { eightsMove: vi.fn(), eightsNextRound: vi.fn(), restartGame: vi.fn(), removePlayer: vi.fn(), leaveParty: vi.fn() };
vi.mock('@/api', () => ({
	watchEights: (_code: string, cb: (state: EightsState | null) => void) => { push = cb; return stop; },
	onServerError: (cb: (message: string) => void) => { refuse = cb; return () => { refuse = undefined; }; },
	eightsMove: (...args: unknown[]) => api.eightsMove(...args),
	eightsNextRound: (...args: unknown[]) => api.eightsNextRound(...args),
	restartGame: (...args: unknown[]) => api.restartGame(...args),
	removePlayer: (...args: unknown[]) => api.removePlayer(...args),
	leaveParty: (...args: unknown[]) => api.leaveParty(...args),
}));

const { default: EightsScreen } = await import('./EightsScreen');

const state = (overrides: Partial<EightsState> = {}): EightsState => ({
	gameNum: 1,
	roundNum: 2,
	moveNum: 14,
	me: 0,
	hand: ['H8', 'HT', 'C3'],
	players: [
		{ pID: 0, name: 'Alice', score: 12, cardCount: 3, inRound: true },
		{ pID: 1, name: 'Bob', score: 40, cardCount: 1, inRound: true },
	],
	topCard: 'H7',
	suit: 'H',
	turn: 0,
	legal: { cards: ['H8', 'HT'], draw: true, pass: false },
	lastPlay: null,
	rules: DEFAULT_CARD_RULES,
	drawPileCount: 31,
	timeLeft: 60,
	result: null,
	gameWinner: null,
	winningScore: 100,
	hostName: 'Alice',
	isHost: true,
	...overrides,
});
const notMyTurn = { turn: 1, legal: { cards: [], draw: false, pass: false } };

const open = (first: EightsState | null = state()) => {
	const view = render(
		<MemoryRouter initialEntries={['/eights/abc234']}>
			<Routes>
				<Route path="/eights/:partyCode" element={<EightsScreen />} />
				<Route path="/join/:partyCode" element={<p>In the lobby</p>} />
			</Routes>
		</MemoryRouter>,
	);
	show(first);
	return view;
};
const show = (next: EightsState | null) => act(() => push?.(next));
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('EightsScreen', () => {
	const scrolledTo: (string | null | undefined)[] = [];
	beforeEach(() => {
		vi.clearAllMocks();
		scrolledTo.length = 0;
		Element.prototype.scrollIntoView = function () { scrolledTo.push((this.querySelector('button') ?? this).getAttribute('aria-label')); };
	});

	it('brings a playable card into view, then the card just drawn', () => {
		open(state({ hand: ['C3', 'HT'], legal: { cards: ['HT'], draw: true, pass: false } }));
		expect(scrolledTo).toEqual(['10 of hearts']);
		show(state({ moveNum: 15, hand: ['C3', 'HT', 'S2'], legal: { cards: ['HT'], draw: true, pass: false } }));
		expect(scrolledTo).toEqual(['10 of hearts', '2 of spades, can\'t be played']);
	});

	it('says it is dealing until the first reply, and leaves the party when closed', () => {
		const { unmount } = render(<MemoryRouter initialEntries={['/eights/abc234']}><Routes><Route path="/eights/:partyCode" element={<EightsScreen />} /></Routes></MemoryRouter>);
		expect(screen.getByText('Getting your cards…')).toBeInTheDocument();
		unmount();
		expect(stop).toHaveBeenCalled();
		expect(api.leaveParty).toHaveBeenCalledWith('abc234');
	});

	it('goes to the lobby when there is no round for this player', () => {
		open(null);
		expect(screen.getByText('In the lobby')).toBeInTheDocument();
	});

	describe('on your turn', () => {
		it('names the cards in words and says what to match', () => {
			open();
			expect(screen.getByText('Your turn. Match hearts or a 7.')).toBeInTheDocument();
			expect(screen.getByText('Match hearts or a 7')).toBeInTheDocument();
			expect(screen.getByRole('img', { name: '7 of hearts' })).toBeInTheDocument();
			expect(button('10 of hearts')).toBeEnabled();
			expect(screen.getByText('1 card')).toBeInTheDocument();
		});

		it('plays a card with Play, sending the state it was chosen on', async () => {
			open();
			expect(button('Play this card')).toBeDisabled();
			await userEvent.click(button('10 of hearts'));
			expect(button('10 of hearts')).toHaveAttribute('aria-pressed', 'true');
			expect(api.eightsMove).not.toHaveBeenCalled();
			await userEvent.click(button('Play this card'));
			expect(api.eightsMove).toHaveBeenCalledWith('abc234', 14, { type: 'play', card: 'HT' });
		});

		it('plays a card on the second tap', async () => {
			open();
			await userEvent.click(button('10 of hearts'));
			await userEvent.click(button('10 of hearts'));
			expect(api.eightsMove).toHaveBeenCalledTimes(1);
		});

		it('does nothing with a card that can\'t be played', async () => {
			open();
			const card = button('3 of clubs, can\'t be played');
			expect(card).toHaveAttribute('aria-disabled', 'true');
			await userEvent.click(card);
			await userEvent.click(card);
			expect(button('Play this card')).toBeDisabled();
			expect(api.eightsMove).not.toHaveBeenCalled();
		});

		it('asks for a suit with an 8', async () => {
			open();
			await userEvent.click(button('8 of hearts'));
			await userEvent.click(button('spades'));
			expect(api.eightsMove).toHaveBeenCalledWith('abc234', 14, { type: 'play', card: 'H8', suit: 'S' });
		});

		it('puts an 8 back on a second tap, so passing is still possible', async () => {
			open(state({ legal: { cards: ['H8'], draw: false, pass: true } }));
			await userEvent.click(button('8 of hearts'));
			expect(screen.queryByRole('button', { name: 'Pass' })).toBeNull();
			await userEvent.click(button('8 of hearts'));
			expect(api.eightsMove).not.toHaveBeenCalled();
			await userEvent.click(button('Pass'));
			expect(api.eightsMove).toHaveBeenCalledWith('abc234', 14, { type: 'pass' });
		});

		it.each([
			['the turn passes', notMyTurn],
			['the round ends', { result: { winner: 1, points: 5 }, legal: { cards: [], draw: false, pass: false } }],
			['the card is gone', { hand: ['C3'], legal: { cards: [], draw: true, pass: false } }],
		])('forgets the selected card once %s', async (_label, overrides) => {
			open();
			await userEvent.click(button('10 of hearts'));
			show(state({ moveNum: 15, ...overrides }));
			show(state({ moveNum: 16 }));
			expect(button('10 of hearts')).toHaveAttribute('aria-pressed', 'false');
		});

		it('needs no suit when the 8 is the last card', async () => {
			open(state({ hand: ['H8'], legal: { cards: ['H8'], draw: true, pass: false } }));
			await userEvent.click(button('8 of hearts'));
			await userEvent.click(button('Play this card'));
			expect(api.eightsMove).toHaveBeenCalledWith('abc234', 14, { type: 'play', card: 'H8' });
		});

		it('draws, then passes once there is nothing left to draw', async () => {
			open(state({ legal: { cards: [], draw: true, pass: false } }));
			expect(screen.getByText('Nothing to play. Draw a card.')).toBeInTheDocument();
			await userEvent.click(button('Draw a card'));
			expect(api.eightsMove).toHaveBeenLastCalledWith('abc234', 14, { type: 'draw' });
			show(state({ moveNum: 19, legal: { cards: [], draw: false, pass: true } }));
			expect(screen.getByText('Nothing to play. Pass your turn.')).toBeInTheDocument();
			await userEvent.click(button('Pass'));
			expect(api.eightsMove).toHaveBeenLastCalledWith('abc234', 19, { type: 'pass' });
		});
	});

	describe('with changed rules', () => {
		const rules: EightsState['rules'] = { powers: { T: 'wild', 2: 'drawTwo', J: 'skip', Q: 'reverse' }, maxDraws: 5, playTo: 1 };

		it('asks for a suit with the wild rank, and plays an 8 like any other card', async () => {
			open(state({ rules }));
			await userEvent.click(button('10 of hearts'));
			expect(screen.getByText('Play the 10 and change the suit to')).toBeInTheDocument();
			await userEvent.click(button('spades'));
			expect(api.eightsMove).toHaveBeenLastCalledWith('abc234', 14, { type: 'play', card: 'HT', suit: 'S' });
			await userEvent.click(button('8 of hearts'));
			await userEvent.click(button('Play this card'));
			expect(api.eightsMove).toHaveBeenLastCalledWith('abc234', 14, { type: 'play', card: 'H8' });
		});

		it('matches only the suit after a wild card, and the rank after an 8', () => {
			open(state({ rules, topCard: 'CT', suit: 'S' }));
			expect(screen.getByText('Match spades')).toBeInTheDocument();
			show(state({ rules, topCard: 'C8', suit: 'C' }));
			expect(screen.getByText('Match clubs or an 8')).toBeInTheDocument();
		});

		it.each([['HJ', 'jack of hearts', 'Skips the next player.'], ['HQ', 'queen of hearts', 'Changes the direction of play.'], ['H2', '2 of hearts', 'The next player draws two and misses their turn.']])('says what %s will do once picked', async (card, name, effect) => {
			open(state({ rules, hand: [card, 'C3'], legal: { cards: [card], draw: true, pass: false } }));
			expect(screen.queryByText(effect)).toBeNull();
			await userEvent.click(button(name));
			expect(screen.getByText(effect)).toBeInTheDocument();
		});

		it('promises nothing for the card that ends the round', async () => {
			open(state({ rules, hand: ['HJ'], legal: { cards: ['HJ'], draw: true, pass: false } }));
			await userEvent.click(button('jack of hearts'));
			expect(button('Play this card')).toBeEnabled();
			expect(screen.queryByText('Skips the next player.')).toBeNull();
		});

		it('says what the last card did', () => {
			open(state({ rules, lastPlay: { player: 1, card: 'H2', missed: 0, drew: 2 } }));
			expect(screen.getByText('Bob played the 2 of hearts. You drew 2 cards and missed a turn.')).toBeInTheDocument();
		});

		it('keeps the rules within reach', () => {
			open(state({ rules }));
			expect(screen.getByText('Rules')).toBeInTheDocument();
			expect(screen.getByText('Jacks skip the next player.')).toBeInTheDocument();
		});

		it('says whose rules they are, with a link to play them again', () => {
			open(state({ rules: { ...rules, name: 'Twos are hell' } }));
			expect(screen.getByText('Rules of Twos are hell')).toBeInTheDocument();
			expect(screen.getByLabelText<HTMLInputElement>('Link to this game').value).toContain('/play#name=Twos+are+hell&wild=T');
		});

		it('says one round decides it, instead of a score to reach', () => {
			open(state({ rules, winningScore: 1, legal: { cards: [], draw: false, pass: false }, result: { winner: null, points: 0 } }));
			expect(screen.getAllByText('One round decides the game.').length).toBeGreaterThan(0);
			expect(screen.queryByText(/First to 1 /)).toBeNull();
		});
	});

	it('lists the others in the order they play after you, with anyone waiting last', () => {
		const seat = (pID: number, name: string, inRound = true) => ({ pID, name, score: 0, cardCount: 5, inRound });
		const names = () => within(screen.getByRole('list', { name: 'Other players, in playing order' })).getAllByRole('listitem').map(item => item.firstChild!.textContent);
		open(state({ me: 1, players: [seat(0, 'Al'), seat(1, 'Bo'), seat(2, 'Cy'), seat(3, 'Di', false)] }));
		expect(names()).toEqual(['Cy', 'Al', 'Di']);
		show(state({ me: 1, players: [seat(2, 'Cy'), seat(1, 'Bo'), seat(0, 'Al'), seat(3, 'Di', false)] }));
		expect(names()).toEqual(['Al', 'Cy', 'Di']);
	});

	it('says whose turn it is, and offers no moves', () => {
		open(state({ ...notMyTurn, topCard: 'C8', suit: 'S' }));
		expect(screen.getByText('Waiting for Bob to play.')).toBeInTheDocument();
		expect(screen.getByText('Match spades')).toBeInTheDocument(); // the called suit, not the card's
		expect(button('Draw a card')).toBeDisabled();
		expect(button('Play this card')).toBeDisabled();
	});

	it('tells a late joiner they are in from the next round', () => {
		open(state({ ...notMyTurn, hand: [], players: [{ ...state().players[0], inRound: false, cardCount: 0 }, state().players[1], { pID: 2, name: 'Cat', score: 0, cardCount: 5, inRound: true }] }));
		expect(screen.getByText('You\'re in from the next round. Waiting for Bob to play.')).toBeInTheDocument();
	});

	it('shows notices, and a refusal until the next update', () => {
		open(state({ notice: 'Bob ran out of time.' }));
		expect(screen.getByText('Bob ran out of time.')).toBeInTheDocument();
		act(() => refuse?.('You can\'t play that card'));
		expect(screen.getByRole('alert')).toHaveTextContent('You can\'t play that card');
		show(state({ moveNum: 15 }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows names as plain text', () => {
		const { container } = open(state({ ...notMyTurn, players: [state().players[0], { ...state().players[1], name: '<img src=x>' }] }));
		expect(screen.getByText('Waiting for <img src=x> to play.')).toBeInTheDocument();
		expect(container.querySelector('img')).toBeNull();
	});

	describe('when a round ends', () => {
		const over = (overrides: Partial<EightsState> = {}) => state({
			legal: { cards: [], draw: false, pass: false }, timeLeft: 0, result: { winner: 1, points: 63 },
			players: [state().players[0], { ...state().players[1], cardCount: 0, score: 63 }], ...overrides,
		});

		it('says who won and lets anyone deal the next round', async () => {
			open(over({ isHost: false }));
			expect(screen.getByRole('heading', { name: 'Bob went out for 63 points.' })).toBeInTheDocument();
			await userEvent.click(button('Next round'));
			expect(api.eightsNextRound).toHaveBeenCalledWith('abc234', 14);
		});

		it.each([
			['the lowest hand won', { players: state().players }, 'Bob had the lowest hand, for 63 points.'],
			['a tie', { result: { winner: null, points: 0 } }, 'Nobody went out, and the lowest hands tied. No points.'],
			['the winner has since been removed', { result: { winner: 9, points: 5 } }, 'The round is over.'],
		])('explains %s', (_label, overrides, headline) => {
			open(over(overrides));
			expect(screen.getByRole('heading', { name: headline })).toBeInTheDocument();
		});

		it('gives the host a rematch once the game is won, and shows why one was refused', async () => {
			open(over({ gameWinner: 1 }));
			expect(screen.getByRole('heading', { name: 'Bob wins the game!' })).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Next round' })).toBeNull();
			await userEvent.click(button('Play again'));
			expect(api.restartGame).toHaveBeenCalledWith('abc234', expect.any(Function));
			act(() => api.restartGame.mock.calls[0][1]('A new game needs at least 2 players'));
			expect(screen.getByRole('alert')).toHaveTextContent('A new game needs at least 2 players');
		});

		it('tells everyone else who can start the rematch', () => {
			open(over({ gameWinner: 1, isHost: false, hostName: 'Bob' }));
			expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
			expect(screen.getByText('Waiting for Bob to start another game.')).toBeInTheDocument();
		});
	});

	describe('removing a player', () => {
		const openScores = () => userEvent.click(screen.getByTitle('Click to view scoreboard'));

		it('asks the host first, and says when it ends the game', async () => {
			open();
			await openScores();
			await userEvent.click(button('Remove Bob'));
			const dialog = screen.getByRole('alertdialog');
			expect(dialog).toHaveTextContent('fewer than 2 players');
			await userEvent.click(within(dialog).getByRole('button', { name: 'Remove them' }));
			expect(api.removePlayer).toHaveBeenCalledWith('abc234', 1, expect.any(Function));
		});

		it.each([['a player who isn\'t the host', { isHost: false }], ['anyone once the game is won', { gameWinner: 1, result: { winner: 1, points: 63 } }]])('is not offered to %s', async (_label, overrides) => {
			open(state(overrides));
			await openScores();
			expect(screen.queryByRole('button', { name: 'Remove Bob' })).toBeNull();
		});
	});
});
