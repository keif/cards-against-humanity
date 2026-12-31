// The rules of Crazy Eights as plain functions: no sockets, timers or storage. Each returns a new
// round and leaves the one it was given alone. CrazyEights.ts runs a party with them.
// Players can change what the cards do (see CardRules); the defaults are ordinary Crazy Eights.

import { cleanLine } from '@/utils/cleanLine';
import { DECK, PlayingCard, Shuffle, Suit, SUITS } from '../cards';

// What a rank can do, and how many ranks can do it. drawTwo gets one: with more, too many simulated
// rounds ran to MAX_TURNS because hands kept refilling.
const POWER_LIMITS = {
	wild: 2, // goes on anything and names the next suit
	skip: 2, // the next player misses their turn
	reverse: 2, // play changes direction; with two players, a skip
	drawTwo: 1, // the next player draws two and misses their turn
} as const;
export type Power = keyof typeof POWER_LIMITS;

export interface CardRules {
	name?: string; // what the player who made these rules called the game: plain text, never HTML
	powers: { [rank: string]: Power }; // by the second character of a card; the rest do nothing special
	handSize?: number; // cards dealt to each player; absent for the usual 5, or 7 with two players
	maxDraws: number; // in one turn
	playTo: number; // points that win the game. A round is always worth at least 1, so 1 means one round
}

export const DEFAULT_RULES: CardRules = { powers: { 8: 'wild' }, maxDraws: 5, playTo: 100 };
const RANKS = [...'23456789TJQKA'];
const HAND_SIZES = [3, 5, 7];
const MAX_DRAWS = [1, 2, 3, 4, 5];
const PLAY_TO = [1, 50, 100, 200];
const MAX_NAME_LENGTH = 40;

export type Move =
	| { type: 'play'; card: PlayingCard; suit?: Suit } // suit names the next suit, with a wild card only
	| { type: 'draw' }
	| { type: 'pass' };

export interface EightsRound {
	rules?: CardRules; // absent in rounds saved before they could be changed
	seats: number[]; // pIDs in turn order
	hands: { [pID: number]: PlayingCard[] };
	drawPile: PlayingCard[]; // the next card is the last one
	discards: PlayingCard[]; // under the top card
	top: PlayingCard;
	suit: Suit; // the suit to match: differs from the top card's after a wild card
	turn: number; // pID
	draws: number; // this turn
	passes: number; // in a row, with nothing left to draw
	turnsPlayed: number;
	// The latest card played and what it did to the next player. The whole table sees this, so it
	// says how many cards they drew and never which.
	lastPlay?: { player: number; card: PlayingCard; missed?: number; drew?: number }; // player and missed are pIDs
	result?: { winner: number | null; points: number }; // set once the round is over; null for a tie
}

// Rounds are usually over within 100 turns, but a few in simulated play never ended.
export const MAX_TURNS = 200;

// Checks rules a client sent. Powers count as one choice: if any of them is wrong, all are the usual ones.
export const parseCardRules = (sent: unknown): CardRules => {
	const { name, powers, handSize, maxDraws, playTo } = (sent ?? {}) as Partial<Record<keyof CardRules, unknown>>;
	const oneOf = (allowed: number[], value: unknown) => allowed.find(known => known === value);
	const cleanName = typeof name === 'string' ? cleanLine(name) : '';
	return {
		name: cleanName.length <= MAX_NAME_LENGTH ? cleanName || undefined : undefined,
		powers: parsePowers(powers) ?? { ...DEFAULT_RULES.powers },
		handSize: oneOf(HAND_SIZES, handSize),
		maxDraws: oneOf(MAX_DRAWS, maxDraws) ?? DEFAULT_RULES.maxDraws,
		playTo: oneOf(PLAY_TO, playTo) ?? DEFAULT_RULES.playTo,
	};
};

const parsePowers = (sent: unknown): CardRules['powers'] | null => {
	if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) return null;
	const powers: CardRules['powers'] = {};
	for (const [rank, value] of Object.entries(sent)) {
		const power = (Object.keys(POWER_LIMITS) as Power[]).find(known => known === value);
		if (!power || !RANKS.includes(rank)) return null;
		powers[rank] = power;
	}
	const chosen = Object.values(powers);
	return chosen.every(power => chosen.filter(other => other === power).length <= POWER_LIMITS[power]) ? powers : null;
};

// Seven cards each for more than five players would leave too few to draw.
export const maxPlayers = ({ handSize }: CardRules): number => handSize === 7 ? 5 : 8;

const rulesOf = (round: EightsRound): CardRules => round.rules ?? DEFAULT_RULES;
const powerOf = (card: PlayingCard, rules: CardRules): Power | undefined => rules.powers[card[1]];

const pointsFor = (card: PlayingCard, rules: CardRules): number => {
	const power = powerOf(card, rules);
	if (power) return power === 'wild' ? 50 : 20;
	if (card[1] === 'A') return 1;
	return Number(card[1]) || 10;
};
export const handPoints = (hand: PlayingCard[], rules = DEFAULT_RULES): number => hand.reduce((total, card) => total + pointsFor(card, rules), 0);

const seatAfter = (seats: number[], pID: number): number => seats[(seats.indexOf(pID) + 1) % seats.length];
const canDraw = (round: EightsRound) => round.drawPile.length + round.discards.length > 0;

export const deal = (seats: number[], first: number, shuffle: Shuffle, rules = DEFAULT_RULES): EightsRound => {
	const drawPile = shuffle([...DECK]);
	const handSize = rules.handSize ?? (seats.length === 2 ? 7 : 5);
	// Before dealing, so there is always a card with no power left to start on.
	const [top] = drawPile.splice(drawPile.findIndex(card => !powerOf(card, rules)), 1);
	const hands = Object.fromEntries(seats.map(pID => [pID, drawPile.splice(0, handSize)]));
	return { rules, seats, hands, drawPile, discards: [], top, suit: top[0] as Suit, turn: first, draws: 0, passes: 0, turnsPlayed: 0 };
};

// What the player whose turn it is may do.
export const legalMoves = (round: EightsRound): { cards: PlayingCard[]; draw: boolean; pass: boolean } => {
	if (round.result) return { cards: [], draw: false, pass: false };
	const rules = rulesOf(round);
	const draw = round.draws < rules.maxDraws && canDraw(round);
	return {
		cards: round.hands[round.turn].filter(card => powerOf(card, rules) === 'wild' || card[0] === round.suit || card[1] === round.top[1]),
		draw,
		pass: !draw,
	};
};

// Checks a move sent by the player whose turn it is. Returns it with only the fields a move has,
// or why it was refused.
export const checkMove = (round: EightsRound, sent: unknown): Move | string => {
	const { type, card, suit } = (sent ?? {}) as { type?: unknown; card?: unknown; suit?: unknown };
	const legal = legalMoves(round);
	if (type === 'draw') return legal.draw ? { type } : 'You can\'t draw any more this turn';
	if (type === 'pass') return legal.pass ? { type } : 'Draw before you pass';
	if (type !== 'play') return 'That isn\'t a move';
	if (typeof card !== 'string' || !legal.cards.includes(card)) return 'You can\'t play that card';
	if (powerOf(card, rulesOf(round)) !== 'wild') return suit === undefined ? { type, card } : 'Only a wild card changes the suit';
	const named = SUITS.find(known => known === suit);
	if (named) return { type, card, suit: named };
	// Nobody follows the last card, so it needs no suit.
	return round.hands[round.turn].length === 1 ? { type, card } : 'Choose a suit for that card';
};

// Nobody went out: the lowest hand wins, or nobody does if that's a tie.
export const lowestHandWins = (round: EightsRound): EightsRound => {
	const points = round.seats.map(pID => handPoints(round.hands[pID], rulesOf(round)));
	const lowest = Math.min(...points);
	if (points.filter(p => p === lowest).length > 1) return { ...round, result: { winner: null, points: 0 } };
	return { ...round, result: winnerTakes(round, round.seats[points.indexOf(lowest)]) };
};

const winnerTakes = (round: EightsRound, winner: number) => ({
	winner,
	points: handPoints(round.seats.filter(pID => pID !== winner).flatMap(pID => round.hands[pID]), rulesOf(round)),
});

const nextTurn = (round: EightsRound): EightsRound => {
	const next = { ...round, turn: seatAfter(round.seats, round.turn), draws: 0, turnsPlayed: round.turnsPlayed + 1 };
	return next.passes >= next.seats.length || next.turnsPlayed >= MAX_TURNS ? lowestHandWins(next) : next;
};

// End the turn without playing: a pass, or a player who is away or out of time.
export const endTurn = (round: EightsRound): EightsRound =>
	nextTurn({ ...round, passes: canDraw(round) ? 0 : round.passes + 1 });

// Give a player the next card. There must be one (see canDraw).
const drawCard = (round: EightsRound, pID: number, shuffle: Shuffle): EightsRound => {
	const reshuffle = round.drawPile.length === 0;
	const drawPile = reshuffle ? shuffle([...round.discards]) : [...round.drawPile];
	const drawn = drawPile.pop()!;
	return { ...round, hands: { ...round.hands, [pID]: [...round.hands[pID], drawn] }, drawPile, discards: reshuffle ? [] : round.discards };
};

// What the card just played does to the next player, or to the direction of play.
const usePower = (round: EightsRound, power: Power | undefined, shuffle: Shuffle): EightsRound => {
	let next = power === 'reverse' ? { ...round, seats: [...round.seats].reverse() } : round;
	if (power !== 'skip' && power !== 'drawTwo' && !(power === 'reverse' && round.seats.length === 2)) return next;

	const missed = seatAfter(next.seats, round.turn);
	const lastPlay = { ...round.lastPlay!, missed };
	if (power !== 'drawTwo') return { ...next, turn: missed, lastPlay };
	let drew = 0;
	for (; drew < 2 && canDraw(next); drew++) next = drawCard(next, missed, shuffle);
	return { ...next, turn: missed, lastPlay: { ...lastPlay, drew } };
};

// The move must have come from checkMove.
export const applyMove = (round: EightsRound, move: Move, shuffle: Shuffle): EightsRound => {
	if (move.type === 'pass') return endTurn(round);

	if (move.type === 'draw') return { ...drawCard(round, round.turn, shuffle), draws: round.draws + 1, passes: 0 };

	const played: EightsRound = {
		...round,
		hands: { ...round.hands, [round.turn]: round.hands[round.turn].filter(card => card !== move.card) },
		passes: 0,
		discards: [...round.discards, round.top],
		top: move.card,
		suit: move.suit ?? move.card[0] as Suit,
		lastPlay: { player: round.turn, card: move.card },
	};
	return played.hands[round.turn].length === 0
		? { ...played, turnsPlayed: round.turnsPlayed + 1, result: winnerTakes(played, round.turn) }
		: nextTurn(usePower(played, powerOf(move.card, rulesOf(round)), shuffle));
};

// Take a player out of a round that's still going. Their cards go under the top card.
export const removeSeat = (round: EightsRound, pID: number): EightsRound => {
	if (!round.seats.includes(pID)) return round;
	const { [pID]: hand, ...hands } = round.hands;
	const next = { ...round, seats: round.seats.filter(seat => seat !== pID), hands, discards: [...round.discards, ...hand], passes: 0, lastPlay: undefined };
	return round.turn === pID ? { ...next, turn: seatAfter(round.seats, pID), draws: 0 } : next;
};
