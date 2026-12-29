import { describe, expect, it } from 'vitest';
import shuffle from 'lodash/shuffle';
import { DECK, PlayingCard, Suit } from '../cards';
import { applyMove, checkMove, deal, EightsRound, endTurn, handPoints, legalMoves, MAX_TURNS, Move, removeSeat } from './rules';
import recorded from './testdata/openspiel.json';

const asIs = (cards: PlayingCard[]) => cards;

const roundOf = (changes: Partial<EightsRound> = {}): EightsRound => ({
	seats: [0, 1, 2],
	hands: { 0: ['H5', 'C9'], 1: ['D2', 'D3'], 2: ['S4', 'S5'] },
	drawPile: ['CK', 'CQ', 'CJ', 'CT', 'C7', 'C6'],
	discards: ['H2'],
	top: 'H3',
	suit: 'H',
	turn: 0,
	draws: 0,
	passes: 0,
	turnsPlayed: 0,
	...changes,
});
const allCards = (round: EightsRound) => [...Object.values(round.hands).flat(), ...round.drawPile, ...round.discards, round.top].sort();

describe('dealing', () => {
	it.each([[2, 7], [3, 5], [8, 5]])('deals %i players %i cards each from one full deck', (players, handSize) => {
		const seats = Array.from({ length: players }, (_, i) => i * 3); // seat numbers can have gaps
		const round = deal(seats, seats[1], shuffle);
		expect(seats.map(pID => round.hands[pID].length)).toEqual(seats.map(() => handSize));
		expect(allCards(round)).toEqual([...DECK].sort());
		expect(new Set(DECK).size).toBe(52);
		expect(round).toMatchObject({ turn: seats[1], draws: 0, passes: 0, turnsPlayed: 0, discards: [] });
		expect(round.suit).toBe(round.top[0]);
	});

	it('never turns up an 8 first', () => {
		const eightsNext = (cards: PlayingCard[]) => {
			const eights = cards.filter(card => card[1] === '8');
			const rest = cards.filter(card => card[1] !== '8');
			return [...rest.slice(0, 14), ...eights, ...rest.slice(14)];
		};
		const round = deal([0, 1], 0, eightsNext);
		expect(round.top[1]).not.toBe('8');
		expect(allCards(round)).toEqual([...DECK].sort());
	});
});

describe('legal moves', () => {
	it('allows the suit, the rank and any 8', () => {
		const round = roundOf({ hands: { 0: ['H5', 'C3', 'S8', 'C9'], 1: ['D2'], 2: ['S4'] } });
		expect(legalMoves(round)).toEqual({ cards: ['H5', 'C3', 'S8'], draw: true, pass: false });
	});

	it('goes by the named suit after an 8, not the suit of the 8', () => {
		const round = roundOf({ top: 'H8', suit: 'C' });
		expect(legalMoves(round).cards).toEqual(['C9']);
	});

	it('stops drawing and allows a pass after five cards', () => {
		expect(legalMoves(roundOf({ draws: 4 }))).toMatchObject({ draw: true, pass: false });
		expect(legalMoves(roundOf({ draws: 5 }))).toMatchObject({ draw: false, pass: true });
	});

	it('allows a pass at once only when there is nothing left to draw or reshuffle', () => {
		expect(legalMoves(roundOf({ drawPile: [] }))).toMatchObject({ draw: true, pass: false });
		expect(legalMoves(roundOf({ drawPile: [], discards: [] }))).toMatchObject({ draw: false, pass: true });
	});

	it('allows nothing once the round is over', () => {
		expect(legalMoves(roundOf({ result: { winner: 1, points: 5 } }))).toEqual({ cards: [], draw: false, pass: false });
	});
});

describe('checking a move a client sent', () => {
	const eights = roundOf({ hands: { 0: ['H8', 'C9'], 1: ['D2'], 2: ['S4'] } });

	it.each<[string, unknown]>([
		['null', null], ['missing', undefined], ['a string', 'draw'], ['an array', ['draw']], ['empty', {}],
		['an unknown type', { type: 'steal' }], ['an inherited name', { type: 'constructor' }], ['a card that is not text', { type: 'play', card: ['H5'] }],
		['no card', { type: 'play' }], ['a card not in hand', { type: 'play', card: 'H9' }], ['another player\'s card', { type: 'play', card: 'D2' }],
		['a card that does not match', { type: 'play', card: 'C9' }], ['a suit with an ordinary card', { type: 'play', card: 'H5', suit: 'C' }],
		['a pass too early', { type: 'pass' }],
	])('refuses %s', (_label, sent) => {
		expect(checkMove(roundOf(), sent)).toEqual(expect.any(String));
	});

	it.each<[string, unknown]>([['no suit', undefined], ['an unknown suit', 'X'], ['a suit that is not text', ['H']], ['an inherited name', 'constructor']])('refuses an 8 with %s', (_label, suit) => {
		expect(checkMove(eights, { type: 'play', card: 'H8', suit })).toBe('Choose a suit for the 8');
	});

	it('returns only the fields a move has', () => {
		expect(checkMove(eights, { type: 'play', card: 'H8', suit: 'D', extra: 1 })).toEqual({ type: 'play', card: 'H8', suit: 'D' });
		expect(checkMove(roundOf(), { type: 'draw', card: 'H5' })).toEqual({ type: 'draw' });
	});

	it('needs no suit when the 8 is the last card', () => {
		const round = roundOf({ hands: { 0: ['C8'], 1: ['D2'], 2: ['S4'] } });
		expect(checkMove(round, { type: 'play', card: 'C8' })).toEqual({ type: 'play', card: 'C8' });
		expect(applyMove(round, { type: 'play', card: 'C8' }, asIs).result).toEqual({ winner: 0, points: 6 });
	});
});

describe('playing', () => {
	it('moves the card to the top and the turn to the next seat, leaving the old round alone', () => {
		const before = roundOf();
		const after = applyMove(before, { type: 'play', card: 'H5' }, asIs);
		expect(after).toMatchObject({ top: 'H5', suit: 'H', turn: 1, turnsPlayed: 1, discards: ['H2', 'H3'] });
		expect(after.hands[0]).toEqual(['C9']);
		expect(before).toEqual(roundOf());
	});

	it('names a suit with an 8', () => {
		const round = roundOf({ hands: { 0: ['H8', 'C9'], 1: ['D2'], 2: ['S4'] } });
		expect(applyMove(round, { type: 'play', card: 'H8', suit: 'D' }, asIs)).toMatchObject({ top: 'H8', suit: 'D' });
	});

	it('keeps the turn while drawing, and starts the next one with no draws', () => {
		let round = roundOf({ passes: 1 });
		for (let drawn = 1; drawn <= 5; drawn++) {
			round = applyMove(round, { type: 'draw' }, asIs);
			expect(round).toMatchObject({ turn: 0, draws: drawn, passes: 0, turnsPlayed: 0 });
		}
		expect(round.hands[0]).toHaveLength(7);
		expect(applyMove(round, { type: 'pass' }, asIs)).toMatchObject({ turn: 1, draws: 0, turnsPlayed: 1 });
	});

	it('goes back to the first seat after the last', () => {
		expect(applyMove(roundOf({ turn: 2, suit: 'S' }), { type: 'play', card: 'S4' }, asIs).turn).toBe(0);
	});

	it('shuffles the discards, but not the top card, back in when the draw pile is empty', () => {
		const round = applyMove(roundOf({ drawPile: [], discards: ['H2', 'S9', 'D9'] }), { type: 'draw' }, cards => [...cards].reverse());
		expect(round).toMatchObject({ top: 'H3', discards: [], drawPile: ['D9', 'S9'] });
		expect(round.hands[0]).toEqual(['H5', 'C9', 'H2']);
	});
});

describe('ending a round', () => {
	it('gives the winner the points left in the other hands', () => {
		const round = roundOf({ hands: { 0: ['H5'], 1: ['D8', 'DK', 'DT'], 2: ['SA', 'S4', 'CJ', 'CQ'] } });
		expect(applyMove(round, { type: 'play', card: 'H5' }, asIs).result).toEqual({ winner: 0, points: 50 + 10 + 10 + 1 + 4 + 10 + 10 });
	});

	it('counts an empty hand as nothing', () => expect(handPoints([])).toBe(0));

	const stuck = { drawPile: [], discards: [], passes: 2 };

	it('goes to the lowest hand when everyone passes with nothing to draw', () => {
		const pass = applyMove(roundOf({ ...stuck, passes: 1 }), { type: 'pass' }, asIs);
		expect(pass).toMatchObject({ passes: 2, turn: 1 });
		expect(pass.result).toBeUndefined();
		expect(applyMove(pass, { type: 'pass' }, asIs).result).toEqual({ winner: 1, points: 14 + 9 });
	});

	it('scores nothing when the lowest hands tie', () => {
		const round = roundOf({ ...stuck, hands: { 0: ['H9'], 1: ['D2', 'D3'], 2: ['S4', 'SA'] } });
		expect(applyMove(round, { type: 'pass' }, asIs).result).toEqual({ winner: null, points: 0 });
	});

	it('does not count passes while there are cards to draw', () => {
		expect(applyMove(roundOf({ draws: 5, passes: 2 }), { type: 'pass' }, asIs)).toMatchObject({ passes: 0, turn: 1 });
	});

	it('goes to the lowest hand after the turn limit', () => {
		const play: Move = { type: 'play', card: 'H5' };
		expect(applyMove(roundOf({ turnsPlayed: MAX_TURNS - 2 }), play, asIs).result).toBeUndefined();
		expect(applyMove(roundOf({ turnsPlayed: MAX_TURNS - 1 }), play, asIs).result).toEqual({ winner: 1, points: 18 });
	});
});

describe('turns and seats the player did not finish', () => {
	it('ends a turn without a move', () => {
		expect(endTurn(roundOf({ draws: 3 }))).toMatchObject({ turn: 1, draws: 0, turnsPlayed: 1, passes: 0 });
		expect(endTurn(roundOf({ drawPile: [], discards: [] }))).toMatchObject({ turn: 1, passes: 1 });
	});

	it('puts a removed player\'s cards under the top card and passes on their turn', () => {
		const before = roundOf({ draws: 2, passes: 1 });
		const after = removeSeat(before, 0);
		expect(after).toMatchObject({ seats: [1, 2], turn: 1, draws: 0, passes: 0, top: 'H3' });
		expect(after.hands[0]).toBeUndefined();
		expect(allCards(after)).toEqual(allCards(before));
		expect(removeSeat(roundOf({ turn: 2 }), 2).turn).toBe(0);
	});

	it('leaves the turn alone when someone else is removed', () => {
		expect(removeSeat(roundOf({ draws: 2 }), 1)).toMatchObject({ seats: [0, 2], turn: 0, draws: 2 });
		expect(removeSeat(roundOf(), 99)).toEqual(roundOf());
	});
});

describe('whole games', () => {
	// OpenSpiel's numbering: 0-51 cards by rank then suit, 52 draw, 53 pass, 54-57 name a suit
	// (and, before the deal, 52-56 pick the dealer).
	const cardOf = (action: number): PlayingCard => 'CDHS'[action % 4] + '23456789TJQKA'[action >> 2];

	it('agrees with a game recorded by OpenSpiel', () => {
		const actions = [...recorded.actions];
		const next = () => actions.shift()!;
		const at = () => recorded.actions.length - actions.length;
		const first = (next() - 52 + 1) % 5;
		const seats = [0, 1, 2, 3, 4];
		const hands: EightsRound['hands'] = { 0: [], 1: [], 2: [], 3: [], 4: [] };
		for (let i = 0; i < 25; i++) hands[(first + i) % 5].push(cardOf(next()));
		const top = cardOf(next());
		const dealt = new Set([top, ...Object.values(hands).flat()]);
		let round = roundOf({ seats, hands, top, suit: top[0] as Suit, turn: first, discards: [], drawPile: DECK.filter(card => !dealt.has(card)) });

		let compared = 0;
		let moves = 0;
		while (actions.length) {
			const listed = recorded.legal.find(({ after }) => after === at());
			if (listed) {
				const legal = legalMoves(round);
				expect(round.turn).toBe(listed.player);
				expect([...legal.cards].sort()).toEqual(listed.actions.filter(a => a < 52).map(cardOf).sort());
				expect([legal.draw, legal.pass]).toEqual([listed.actions.includes(52), listed.actions.includes(53)]);
				compared++;
			}
			const action = next();
			let sent: Move;
			if (action === 52) {
				// The next action is the card drawn: put it on top of the pile.
				const drawn = cardOf(next());
				round = { ...round, drawPile: [...round.drawPile.filter(card => card !== drawn), drawn] };
				sent = { type: 'draw' };
			} else if (action === 53) sent = { type: 'pass' };
			else {
				const card = cardOf(action);
				sent = card[1] === '8' ? { type: 'play', card, suit: 'CDHS'[next() - 54] as Suit } : { type: 'play', card };
			}
			expect(checkMove(round, sent)).toEqual(sent);
			// This recording was made without reshuffling, so there is never a discard pile to draw from.
			round = { ...applyMove(round, sent, asIs), discards: [] };
			moves++;
		}
		expect([moves, compared]).toEqual([58, 18]);
		// Not OpenSpiel's score: it counts number cards by their place in the deck, not their face value.
		expect(round.result).toEqual({ winner: 4, points: 38 + 34 + 21 + 45 });
	});

	it.each([2, 3, 4, 5, 6, 7, 8])('always finishes with %i players and never loses or repeats a card', players => {
		const seats = Array.from({ length: players }, (_, i) => i);
		for (let game = 0; game < 50; game++) {
			let round = deal(seats, game % players, shuffle);
			while (!round.result) {
				const { cards, draw, pass } = legalMoves(round);
				expect(cards.length > 0 || draw || pass).toBe(true);
				// Any legal move, not a sensible one, to reach the odd corners.
				const options: Move[] = [
					...cards.map((card): Move => ({ type: 'play', card, ...(card[1] === '8' && { suit: shuffle(['C', 'D', 'H', 'S'] as const)[0] }) })),
					...(draw ? [{ type: 'draw' } as const] : []),
					...(pass ? [{ type: 'pass' } as const] : []),
				];
				const move = shuffle(options)[0];
				if (checkMove(round, move) === null || typeof checkMove(round, move) === 'string') throw new Error(`refused ${JSON.stringify(move)}`);
				round = applyMove(round, move, shuffle);
				if (allCards(round).join() !== [...DECK].sort().join()) throw new Error('cards went missing');
			}
			expect(round.turnsPlayed).toBeLessThanOrEqual(MAX_TURNS);
		}
	});
});
