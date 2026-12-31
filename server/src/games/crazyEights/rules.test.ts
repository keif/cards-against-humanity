import { describe, expect, it } from 'vitest';
import shuffle from 'lodash/shuffle';
import { DECK, PlayingCard, Suit } from '../cards';
import { applyMove, CardRules, checkMove, deal, DEFAULT_RULES, EightsRound, endTurn, handPoints, legalMoves, MAX_TURNS, maxPlayers, Move, parseCardRules, Power, removeSeat } from './rules';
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
			return [...eights, ...rest];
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
		expect(checkMove(eights, { type: 'play', card: 'H8', suit })).toBe('Choose a suit for that card');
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

describe('card powers', () => {
	const rules: CardRules = { ...DEFAULT_RULES, powers: { 9: 'wild', 2: 'drawTwo', J: 'skip', Q: 'reverse' } };
	const withPowers = (changes: Partial<EightsRound> = {}) => roundOf({ rules, ...changes });
	const twoPlayers = { seats: [0, 1], hands: { 0: ['HQ', 'HJ', 'H2', 'C3'], 1: ['D4', 'D3'] } };
	const four = { seats: [0, 1, 2, 3], hands: { 0: ['HQ', 'HJ', 'H2', 'C4'], 1: ['HK', 'D3'], 2: ['S4', 'S5'], 3: ['S6', 'S7'] } };
	const play = (round: EightsRound, card: PlayingCard) => {
		expect(checkMove(round, { type: 'play', card })).toEqual({ type: 'play', card });
		return applyMove(round, { type: 'play', card }, asIs);
	};

	it('makes the chosen rank wild, and an 8 ordinary', () => {
		const round = withPowers({ hands: { 0: ['C9', 'C8', 'H8'], 1: ['D3'], 2: ['S4'] } });
		expect(legalMoves(round).cards).toEqual(['C9', 'H8']);
		expect(checkMove(round, { type: 'play', card: 'C9' })).toBe('Choose a suit for that card');
		expect(checkMove(round, { type: 'play', card: 'H8', suit: 'D' })).toBe('Only a wild card changes the suit');
		expect(applyMove(round, { type: 'play', card: 'C9', suit: 'D' }, asIs)).toMatchObject({ top: 'C9', suit: 'D', turn: 1 });
	});

	it('plays with no wild cards at all', () => {
		expect(legalMoves(roundOf({ rules: { ...rules, powers: {} }, hands: { 0: ['C8', 'H5'], 1: [], 2: [] } })).cards).toEqual(['H5']);
	});

	it('skips the next player, who may be the only other one', () => {
		expect(play(withPowers(four), 'HJ')).toMatchObject({ turn: 2, turnsPlayed: 1, lastPlay: { player: 0, card: 'HJ', missed: 1 } });
		expect(play(withPowers({ ...four, turn: 3, hands: { ...four.hands, 3: ['HJ', 'S7'] } }), 'HJ').turn).toBe(1);
		expect(play(withPowers(twoPlayers), 'HJ')).toMatchObject({ turn: 0, draws: 0 });
	});

	it('changes direction, and back again', () => {
		const back = play(withPowers(four), 'HQ');
		expect(back).toMatchObject({ turn: 3, seats: [3, 2, 1, 0], lastPlay: { player: 0, card: 'HQ' } });
		expect(back.lastPlay).not.toHaveProperty('missed');
		expect(endTurn(back).turn).toBe(2);
		expect(play({ ...back, hands: { ...back.hands, 3: ['CQ', 'S7'] } }, 'CQ')).toMatchObject({ turn: 0, seats: [0, 1, 2, 3] });
	});

	it('gives the player another turn when reversing with two players', () => {
		expect(play(withPowers(twoPlayers), 'HQ')).toMatchObject({ turn: 0, lastPlay: { missed: 1 } });
	});

	it('keeps going backwards after a player is removed', () => {
		const back = play(withPowers(four), 'HQ');
		expect(removeSeat(back, 3).turn).toBe(2);
		expect(endTurn(removeSeat(back, 2)).turn).toBe(1);
	});

	it('makes the next player draw two and miss their turn', () => {
		const after = play(withPowers(four), 'H2');
		expect(after).toMatchObject({ turn: 2, lastPlay: { player: 0, card: 'H2', missed: 1, drew: 2 }, drawPile: ['CK', 'CQ', 'CJ', 'CT'] });
		expect(after.hands[1]).toEqual(['HK', 'D3', 'C6', 'C7']);
		expect(play(withPowers(twoPlayers), 'H2')).toMatchObject({ turn: 0, lastPlay: { missed: 1, drew: 2 } });
	});

	it.each([
		['shuffles the discards in for the second card', ['CK'], ['D9'], 2],
		['draws the card just covered when nothing else is left', [], [], 1],
	])('%s', (_label, drawPile, discards, drew) => {
		const before = withPowers({ ...four, drawPile, discards });
		const after = play(before, 'H2');
		expect(after.lastPlay).toEqual({ player: 0, card: 'H2', missed: 1, drew });
		expect(after.hands[1]).toHaveLength(2 + drew);
		expect(allCards(after)).toEqual(allCards(before));
	});

	it('says only how many cards were drawn, not which', () => {
		expect(Object.keys(play(withPowers(four), 'H2').lastPlay!).sort()).toEqual(['card', 'drew', 'missed', 'player']);
	});

	it('forgets the last play when someone is removed, since it may name them', () => {
		expect(removeSeat(play(withPowers(four), 'HJ'), 1).lastPlay).toBeUndefined();
	});

	it('ends the round at once when the last card has a power', () => {
		const after = play(withPowers({ hands: { 0: ['H2'], 1: ['D9', 'DJ'], 2: ['S8'] } }), 'H2');
		expect(after.result).toEqual({ winner: 0, points: 50 + 20 + 8 });
		expect(after.hands[1]).toEqual(['D9', 'DJ']);
		expect(after.lastPlay).toEqual({ player: 0, card: 'H2' });
	});

	it('counts wild cards as 50, other powers as 20 and the rest as usual', () => {
		expect(handPoints(['D9', 'D2', 'DJ', 'DQ', 'D8', 'DA', 'DK'], rules)).toBe(50 + 20 + 20 + 20 + 8 + 1 + 10);
	});

	it('limits draws to the chosen number', () => {
		const round = roundOf({ rules: { ...rules, maxDraws: 1 } });
		expect(legalMoves(round)).toMatchObject({ draw: true, pass: false });
		expect(legalMoves({ ...round, draws: 1 })).toMatchObject({ draw: false, pass: true });
	});

	it('deals the chosen number of cards and starts on a card with no power', () => {
		const powersFirst = (cards: PlayingCard[]) => [...cards].sort((a, b) => Number(b[1] in rules.powers) - Number(a[1] in rules.powers));
		const round = deal([0, 1], 0, powersFirst, { ...rules, handSize: 3 });
		expect(round.hands[0]).toHaveLength(3);
		expect(rules.powers).not.toHaveProperty(round.top[1]);
		expect(round.rules).toEqual({ ...rules, handSize: 3 });
		expect(allCards(round)).toEqual([...DECK].sort());
	});

	it('seats fewer players when dealing seven', () => {
		expect([undefined, 3, 5, 7].map(handSize => maxPlayers({ ...rules, handSize }))).toEqual([8, 8, 8, 5]);
	});
});

describe('checking rules a client sent', () => {
	it('keeps rules within the limits, in a fixed order and with nothing extra', () => {
		const sent = { powers: { J: 'skip', 2: 'drawTwo', 8: 'wild', 9: 'wild' }, handSize: 7, maxDraws: 1, playTo: 1, extra: 'x' };
		expect(parseCardRules(sent)).toEqual({ powers: { 2: 'drawTwo', 8: 'wild', 9: 'wild', J: 'skip' }, handSize: 7, maxDraws: 1, playTo: 1 });
		expect(parseCardRules({ ...sent, powers: {} }).powers).toEqual({});
	});

	it.each([undefined, null, 'wild', 7, [], {}])('uses Crazy Eights for %j', sent => {
		expect(parseCardRules(sent)).toEqual(DEFAULT_RULES);
	});

	it.each<[string, unknown]>([
		['null', null], ['text', 'wild'], ['a list', ['wild']], ['an unknown rank', { 1: 'wild' }], ['a lower-case rank', { j: 'skip' }],
		['an unknown power', { 8: 'steal' }], ['an inherited name', { 8: 'constructor' }], ['a power that is not text', { 8: ['wild'] }],
		['__proto__', JSON.parse('{"__proto__":{"8":"skip"},"2":"wild"}')],
		['three wild ranks', { 7: 'wild', 8: 'wild', 9: 'wild' }], ['two draw-two ranks', { 2: 'drawTwo', 3: 'drawTwo' }],
	])('uses the usual powers when sent %s', (_label, powers) => {
		expect(parseCardRules({ powers, maxDraws: 3 })).toEqual({ ...DEFAULT_RULES, maxDraws: 3 });
	});

	it.each([null, '5', 0, -1, 4.5, 6, 99, NaN, Infinity, 1e308, [5], {}])('uses the usual number for %j', value => {
		expect(parseCardRules({ powers: {}, handSize: value, maxDraws: value, playTo: value })).toEqual({ ...DEFAULT_RULES, powers: {} });
	});

	it('keeps a name as one tidy line of plain text', () => {
		const nameOf = (name: unknown) => parseCardRules({ name }).name;
		expect(nameOf('  Twos\n\tare\u0000 hell ')).toBe('Twos are hell');
		expect(nameOf('ab\u202ecd\u200b')).toBe('abcd');
		expect(nameOf('<b>Fun</b> 👩‍👩‍👧 café')).toBe('<b>Fun</b> 👩‍👩‍👧 café'); // shown as text, so nothing to strip
		expect(nameOf('x'.repeat(40))).toHaveLength(40);
	});

	it.each([undefined, null, '', ' \n\u0000', 'x'.repeat(41), 7, true, ['Fun'], { toString: 'Fun' }])('has no name when sent %j', name => {
		expect(parseCardRules({ name, maxDraws: 3 })).toEqual({ ...DEFAULT_RULES, maxDraws: 3 });
	});

	it('never hands out the defaults themselves to be changed', () => {
		parseCardRules(undefined).powers.K = 'wild';
		expect(DEFAULT_RULES.powers).toEqual({ 8: 'wild' });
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

	const playOut = (players: number, first: number, rules: CardRules) => {
		let round = deal(Array.from({ length: players }, (_, i) => i), first, shuffle, rules);
		while (!round.result) {
			const { cards, draw, pass } = legalMoves(round);
			expect(cards.length > 0 || draw || pass).toBe(true);
			// Any legal move, not a sensible one, to reach the odd corners.
			const options: Move[] = [
				...cards.map((card): Move => ({ type: 'play', card, ...(rules.powers[card[1]] === 'wild' && { suit: shuffle(['C', 'D', 'H', 'S'] as const)[0] }) })),
				...(draw ? [{ type: 'draw' } as const] : []),
				...(pass ? [{ type: 'pass' } as const] : []),
			];
			const move = shuffle(options)[0];
			if (typeof checkMove(round, move) === 'string') throw new Error(`refused ${JSON.stringify(move)}`);
			round = applyMove(round, move, shuffle);
			if (allCards(round).join() !== [...DECK].sort().join()) throw new Error('cards went missing');
		}
		expect(round.turnsPlayed).toBeLessThanOrEqual(MAX_TURNS);
	};
	const pick = <T,>(options: readonly T[]) => shuffle(options)[0];
	const randomRules = (): CardRules => {
		const ranks = shuffle([...'23456789TJQKA']);
		const powers: Power[] = (['wild', 'wild', 'skip', 'skip', 'reverse', 'reverse', 'drawTwo'] as const).filter(() => Math.random() < 0.5);
		return {
			powers: Object.fromEntries(powers.map((power, i) => [ranks[i], power])),
			handSize: pick([undefined, 3, 5, 7]), maxDraws: pick([1, 2, 3, 4, 5]), playTo: pick([1, 50, 100, 200]),
		};
	};

	it.each([2, 3, 4, 5, 6, 7, 8])('always finishes with %i players and never loses or repeats a card', players => {
		for (let game = 0; game < 50; game++) playOut(players, game % players, DEFAULT_RULES);
	});

	it.each([2, 3, 4, 5, 6, 7, 8])('always finishes with %i players whatever the allowed rules', players => {
		for (let game = 0; game < 100; game++) {
			const rules = randomRules();
			if (players > maxPlayers(rules)) rules.handSize = undefined;
			expect(parseCardRules(JSON.parse(JSON.stringify(rules)))).toEqual(rules);
			playOut(players, game % players, rules);
		}
	});
});
