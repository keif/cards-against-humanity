import { describe, expect, it } from 'vitest';
import shuffle from 'lodash/shuffle';
import { DECK, PlayingCard, SUITS } from '../cards';
import { addSeat, applyAsk, Ask, checkAsk, deal, endTurn, finish, FishRound, MAX_TURNS, Rank, removeSeat } from './rules';
import recorded from './testdata/openspiel.json';

const asIs = (cards: PlayingCard[]) => cards;

const roundOf = (changes: Partial<FishRound> = {}): FishRound => ({
	seats: [0, 1, 2],
	hands: { 0: ['H7', 'C9'], 1: ['D7', 'S7', 'D3'], 2: ['S4', 'S5'] },
	books: { 0: [], 1: [], 2: [] },
	pond: ['CK', 'CQ', 'CJ'], // CJ is drawn next
	turn: 0,
	turnsPlayed: 10,
	log: [],
	lastTurn: {},
	drawn: {},
	...changes,
});
const four = (rank: Rank) => SUITS.map(suit => suit + rank);
const cardCount = (round: FishRound) => round.pond.length
	+ round.seats.reduce((total, pID) => total + round.hands[pID].length + 4 * round.books[pID].length, 0);

describe('Go Fish rules', () => {
	describe('dealing', () => {
		it.each([[2, 7], [3, 5], [6, 5]])('deals %i players %i cards each', (players, each) => {
			const round = deal([...Array(players).keys()], 0, asIs);
			for (const pID of round.seats) expect(round.hands[pID].length + 4 * round.books[pID].length).toBe(each);
			expect(cardCount(round)).toBe(52);
			expect(new Set([...round.pond, ...Object.values(round.hands).flat()]).size).toBe(round.pond.length + Object.values(round.hands).flat().length);
			expect(round).toMatchObject({ turn: 0, turnsPlayed: 0, log: [], drawn: {} });
		});

		it('lays down four of a kind dealt in one hand', () => {
			const dealt = [...four('9'), 'H2'];
			const round = deal([4, 7, 9], 7, () => [...dealt, ...DECK.filter(card => !dealt.includes(card))]);
			expect(round.books[4]).toEqual(['9']);
			expect(round.hands[4]).toEqual(['H2']);
			expect(round.turn).toBe(7);
		});
	});

	describe('checking an ask', () => {
		it('accepts a rank you hold, asked of someone with cards, and keeps only its two fields', () => {
			expect(checkAsk(roundOf(), { target: 1, rank: '7', extra: true })).toEqual({ target: 1, rank: '7' });
		});

		it.each([
			['yourself', 0], ['nobody', undefined], ['someone not here', 9], ['a number as text', '1'], ['a list', [1]], ['a built-in name', 'constructor'], ['NaN', NaN],
		])('refuses asking %s', (_label, target) => {
			expect(checkAsk(roundOf(), { target, rank: '7' })).toBe('Choose another player to ask');
		});

		it('refuses asking someone with no cards', () => {
			expect(checkAsk(roundOf({ hands: { 0: ['H7'], 1: [], 2: ['S4'] } }), { target: 1, rank: '7' })).toBe('That player has no cards');
		});

		it.each(['4', '', undefined, null, 7, 'H7', ['7'], '7; DROP TABLE'])('refuses asking for %j without holding it', rank => {
			expect(checkAsk(roundOf(), { target: 1, rank })).toBe('Ask for a rank you hold');
		});

		it.each([undefined, null, 5, 'ask', []])('refuses %j', sent => {
			expect(checkAsk(roundOf(), sent)).toBe('Choose another player to ask');
		});
	});

	describe('asking', () => {
		it('takes every card of the rank and goes again', () => {
			const before = roundOf();
			const after = applyAsk(before, { target: 1, rank: '7' });
			expect(after.hands).toEqual({ 0: ['H7', 'C9', 'D7', 'S7'], 1: ['D3'], 2: ['S4', 'S5'] });
			expect(after).toMatchObject({ turn: 0, turnsPlayed: 10, pond: before.pond });
			expect(after.log).toEqual([{ asker: 0, target: 1, rank: '7', got: 2, lucky: false, turn: 10 }]);
			expect(before).toEqual(roundOf());
		});

		it('fishes when they have none, and the turn passes on', () => {
			const after = applyAsk(roundOf(), { target: 2, rank: '7' });
			expect(after.hands[0]).toEqual(['H7', 'C9', 'CJ']);
			expect(after).toMatchObject({ turn: 1, turnsPlayed: 11, pond: ['CK', 'CQ'], drawn: { 0: 'CJ' } });
			expect(after.log).toEqual([{ asker: 0, target: 2, rank: '7', got: 0, lucky: false, turn: 10 }]);
		});

		it('goes again after fishing the rank asked for', () => {
			const after = applyAsk(roundOf({ pond: ['CK', 'C7'] }), { target: 2, rank: '7' });
			expect(after).toMatchObject({ turn: 0, turnsPlayed: 10, log: [{ got: 0, lucky: true }], drawn: { 0: 'C7' } });
		});

		it('ends the turn when the pond is empty', () => {
			const after = applyAsk(roundOf({ pond: [] }), { target: 2, rank: '7' });
			expect(after).toMatchObject({ turn: 1, hands: { 0: ['H7', 'C9'] }, drawn: {} });
		});

		it('forgets the last card drawn once that player asks again', () => {
			expect(applyAsk(roundOf({ drawn: { 0: 'C9', 1: 'D3' } }), { target: 1, rank: '7' }).drawn).toEqual({ 1: 'D3' });
		});
	});

	describe('books', () => {
		it('lays one down from an ask', () => {
			const after = applyAsk(roundOf({ hands: { 0: ['H7', 'C7', 'C9'], 1: ['D7', 'S7'], 2: ['S4'] } }), { target: 1, rank: '7' });
			expect(after).toMatchObject({ books: { 0: ['7'] }, hands: { 0: ['C9'], 1: [] }, turn: 0, log: [{ got: 2, book: '7' }] });
		});

		it('names a book fished in another rank only through the books, which everyone sees', () => {
			const after = applyAsk(roundOf({ hands: { 0: ['H7', 'CJ', 'HJ', 'SJ'], 1: ['D3'], 2: ['S4'] }, pond: ['C2', 'DJ'] }), { target: 1, rank: '7' });
			expect(after).toMatchObject({ books: { 0: ['J'] }, hands: { 0: ['H7'] }, turn: 1 });
			expect(after.log[0]).toMatchObject({ lucky: false, book: 'J' });
		});

		it('draws a card and carries on when a book empties your hand', () => {
			const after = applyAsk(roundOf({ hands: { 0: ['H7', 'C7', 'D7'], 1: ['S7', 'D3'], 2: ['S4'] } }), { target: 1, rank: '7' });
			expect(after).toMatchObject({ turn: 0, turnsPlayed: 10, hands: { 0: ['CJ'] }, drawn: { 0: 'CJ' } });
		});
	});

	describe('players who can\'t ask', () => {
		it('skips an empty hand once the pond is empty', () => {
			const after = applyAsk(roundOf({ hands: { 0: ['H7'], 1: [], 2: ['S4'] }, pond: [] }), { target: 2, rank: '7' });
			expect(after).toMatchObject({ turn: 2, turnsPlayed: 12 });
		});

		it('passes on when nobody else has cards, so the next player draws', () => {
			const after = applyAsk(roundOf({ hands: { 0: ['H7', 'C9'], 1: ['D7'], 2: [] } }), { target: 1, rank: '7' });
			expect(after).toMatchObject({ turn: 1, hands: { 0: ['H7', 'C9', 'D7'], 1: ['CJ'], 2: [] } });
		});
	});

	describe('the end', () => {
		const last = { hands: { 0: ['H7', 'C7'], 1: ['D7', 'S7'], 2: [] }, pond: [] };

		it('comes when every card is in a book, and most books wins', () => {
			const after = applyAsk(roundOf({ ...last, books: { 0: ['2', '3'], 1: ['4', '5'], 2: ['6'] } }), { target: 1, rank: '7' });
			expect(after.result).toEqual({ winners: [0] });
		});

		it('is shared by everyone who ties', () => {
			const after = applyAsk(roundOf({ ...last, books: { 0: ['2'], 1: ['4', '5'], 2: ['6'] } }), { target: 1, rank: '7' });
			expect(after.result).toEqual({ winners: [0, 1] });
		});

		it('comes after a set number of turns if nobody plays on', () => {
			let round = roundOf({ turnsPlayed: 0, books: { 0: [], 1: ['2'], 2: [] } });
			for (let i = 1; i < MAX_TURNS; i++) round = endTurn(round);
			expect(round.result).toBeUndefined();
			expect(endTurn(round).result).toEqual({ winners: [1] });
		});

		it('can be called early', () => {
			expect(finish(roundOf({ books: { 0: [], 1: [], 2: ['2'] } })).result).toEqual({ winners: [2] });
		});
	});

	describe('coming and going', () => {
		it('deals a late player five cards from the pond, last in turn order', () => {
			const pond = ['C2', ...four('J'), 'H2'];
			const after = addSeat(roundOf({ pond }), 5);
			expect(after).toMatchObject({ seats: [0, 1, 2, 5], turn: 0, books: { 5: ['J'] }, hands: { 5: ['H2'] }, pond: ['C2'] });
		});

		it('leaves them waiting when the pond is too low', () => {
			const round = roundOf({ pond: ['C2', 'C3', 'C4', 'C5'] });
			expect(addSeat(round, 5)).toBe(round);
		});

		it('returns a leaver\'s hand to the pond, and takes their books and asks away', () => {
			const log = [[0, 1], [1, 2], [0, 2]].map(([asker, target]) => ({ asker, target, rank: '7', got: 0, lucky: false, turn: 9 }));
			const after = removeSeat(roundOf({ books: { 0: ['2'], 1: ['4'], 2: [] }, log, drawn: { 1: 'D3', 2: 'S4' } }), 1, asIs);
			expect(after.seats).toEqual([0, 2]);
			expect(after.hands).toEqual({ 0: ['H7', 'C9'], 2: ['S4', 'S5'] });
			expect([...after.pond].sort()).toEqual(['CJ', 'CK', 'CQ', 'D3', 'D7', 'S7']);
			expect(after).toMatchObject({ books: { 0: ['2'], 2: [] }, drawn: { 2: 'S4' }, turn: 0 });
			expect(after.log).toEqual([log[2]]);
		});

		it('moves the turn on when the leaver had it', () => {
			expect(removeSeat(roundOf({ turn: 2 }), 2, asIs).turn).toBe(0);
			expect(removeSeat(roundOf(), 0, asIs).turn).toBe(1);
		});

		it('ends the game if only finished books are left', () => {
			const after = removeSeat(roundOf({ hands: { 0: [], 1: [], 2: [] }, pond: [], books: { 0: ['2'], 1: [], 2: ['3', '4'] } }), 2, asIs);
			expect(after.result).toEqual({ winners: [0] });
		});

		it('ignores someone who was never dealt in', () => {
			const round = roundOf();
			expect(removeSeat(round, 9, asIs)).toBe(round);
		});
	});

	it('keeps one lap of asks, which is all anyone is shown', () => {
		let round = roundOf({ hands: { 0: ['H7'], 1: ['D3'], 2: ['S4'] }, pond: [] });
		for (let i = 0; i < 30; i++) {
			const target = round.seats.find(pID => pID !== round.turn)!;
			round = applyAsk(round, { target, rank: round.hands[round.turn][0][1] });
		}
		expect(round.log.map(({ turn }) => turn)).toEqual([37, 38, 39]);
	});

	// See testdata/openspiel.json for where this game comes from.
	it('agrees with a game recorded by OpenSpiel', () => {
		const suits = new Map<string, number>();
		// The recording has ranks only, so give each one the next unused suit.
		const cards = (ranks: string) => [...ranks].map(rank => {
			const used = suits.get(rank) ?? 0;
			suits.set(rank, used + 1);
			return SUITS[used] + rank;
		});
		const ranks = (hand: PlayingCard[]) => hand.map(card => card[1]).sort((a, b) => order(a) - order(b)).join('');
		const order = (rank: string) => '23456789TJQKA'.indexOf(rank);
		const deck = [...cards(recorded.deal), ...cards(recorded.draws).reverse()];
		expect(new Set(deck).size).toBe(52);

		let round = deal([0, 1], 0, () => deck);
		let compared = 0;
		for (let asks = 0; asks <= recorded.asks.length; asks++) {
			const position = recorded.positions.find(({ after }) => after === asks);
			if (position) {
				compared++;
				expect([ranks(round.hands[0]), ranks(round.hands[1])]).toEqual(position.hands);
				expect([round.books[0].length, round.books[1].length]).toEqual(position.books);
				expect(ranks(round.pond)).toBe(position.pond);
				expect(!!round.result).toBe(position.over === true);
				if (position.asks) {
					expect(round.turn).toBe(position.turn);
					const legal = [0, 1].flatMap(target => [...'23456789TJQKA'].filter(rank => typeof checkAsk(round, { target, rank }) !== 'string').map(rank => `${target}${rank}`));
					expect(legal).toEqual(position.asks);
				}
			}
			if (asks === recorded.asks.length) break;
			const ask = checkAsk(round, { target: Number(recorded.asks[asks][0]), rank: recorded.asks[asks][1] });
			if (typeof ask === 'string') throw new Error(`ask ${asks}: ${ask}`);
			round = applyAsk(round, ask);
		}
		expect(compared).toBe(12);
		expect(round.result).toEqual({ winners: [0] });
	});

	it.each([2, 3, 4, 5, 6])('always finishes with %i players, never losing or copying a card', players => {
		const pick = <T>(from: T[]) => from[Math.floor(Math.random() * from.length)];
		for (let game = 0; game < 100; game++) {
			let round = deal([...Array(players).keys()], 0, shuffle);
			let nextPID = players;
			let removedBooks = 0;
			for (let step = 0; !round.result; step++) {
				if (step > 5000) throw new Error('still going');
				const roll = Math.random();
				if (roll < 0.02 && round.seats.length > 2) {
					const leaver = pick(round.seats);
					removedBooks += round.books[leaver].length;
					round = removeSeat(round, leaver, shuffle);
				} else if (roll < 0.04 && round.seats.length < 6) {
					round = addSeat(round, nextPID++);
				} else if (roll < 0.08) {
					round = endTurn(round);
				} else {
					const targets = round.seats.filter(pID => pID !== round.turn && round.hands[pID].length);
					const ask: Ask = { target: pick(targets), rank: pick(round.hands[round.turn])[1] };
					expect(checkAsk(round, ask)).toEqual(ask);
					round = applyAsk(round, ask);
				}
				const held = [...round.pond, ...Object.values(round.hands).flat()];
				if (new Set(held).size !== held.length || cardCount(round) + 4 * removedBooks !== 52) throw new Error('cards went missing');
			}
			expect(round.result.winners.length).toBeGreaterThan(0);
		}
	});
});
