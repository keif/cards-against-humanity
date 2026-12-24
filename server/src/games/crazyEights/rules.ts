// The rules of Crazy Eights as plain functions: no sockets, timers or storage. Each returns a new
// round and leaves the one it was given alone. CrazyEights.ts runs a party with them.

export const SUITS = ['C', 'D', 'H', 'S'] as const;
export type Suit = typeof SUITS[number];
export type PlayingCard = string; // suit then rank: 'H8', 'ST'
export type Move =
	| { type: 'play'; card: PlayingCard; suit?: Suit } // suit names the next suit, with an 8 only
	| { type: 'draw' }
	| { type: 'pass' };

export interface EightsRound {
	seats: number[]; // pIDs in turn order
	hands: { [pID: number]: PlayingCard[] };
	drawPile: PlayingCard[]; // the next card is the last one
	discards: PlayingCard[]; // under the top card
	top: PlayingCard;
	suit: Suit; // the suit to match: differs from the top card's after an 8
	turn: number; // pID
	draws: number; // this turn
	passes: number; // in a row, with nothing left to draw
	turnsPlayed: number;
	result?: { winner: number | null; points: number }; // set once the round is over; null for a tie
}

type Shuffle = (cards: PlayingCard[]) => PlayingCard[]; // passed in so tests control it

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const MAX_DRAWS = 5;
// Rounds are usually over within 100 turns, but a few in simulated play never ended.
export const MAX_TURNS = 200;
export const DECK: readonly PlayingCard[] = SUITS.flatMap(suit => [...'23456789TJQKA'].map(rank => suit + rank));

const isEight = (card: PlayingCard) => card[1] === '8';

const pointsFor = (card: PlayingCard): number => {
	if (isEight(card)) return 50;
	if (card[1] === 'A') return 1;
	return Number(card[1]) || 10;
};
export const handPoints = (hand: PlayingCard[]): number => hand.reduce((total, card) => total + pointsFor(card), 0);

const seatAfter = (seats: number[], pID: number): number => seats[(seats.indexOf(pID) + 1) % seats.length];
const canDraw = (round: EightsRound) => round.drawPile.length + round.discards.length > 0;

export const deal = (seats: number[], first: number, shuffle: Shuffle): EightsRound => {
	const drawPile = shuffle([...DECK]);
	const handSize = seats.length === 2 ? 7 : 5;
	const hands = Object.fromEntries(seats.map(pID => [pID, drawPile.splice(0, handSize)]));
	const [top] = drawPile.splice(drawPile.findIndex(card => !isEight(card)), 1);
	return { seats, hands, drawPile, discards: [], top, suit: top[0] as Suit, turn: first, draws: 0, passes: 0, turnsPlayed: 0 };
};

// What the player whose turn it is may do.
export const legalMoves = (round: EightsRound): { cards: PlayingCard[]; draw: boolean; pass: boolean } => {
	if (round.result) return { cards: [], draw: false, pass: false };
	const draw = round.draws < MAX_DRAWS && canDraw(round);
	return {
		cards: round.hands[round.turn].filter(card => isEight(card) || card[0] === round.suit || card[1] === round.top[1]),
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
	if (!isEight(card)) return suit === undefined ? { type, card } : 'Only an 8 changes the suit';
	const named = SUITS.find(known => known === suit);
	if (named) return { type, card, suit: named };
	// Nobody follows the last card, so it needs no suit.
	return round.hands[round.turn].length === 1 ? { type, card } : 'Choose a suit for the 8';
};

// Nobody went out: the lowest hand wins, or nobody does if that's a tie.
const lowestHandWins = (round: EightsRound): EightsRound => {
	const points = round.seats.map(pID => handPoints(round.hands[pID]));
	const lowest = Math.min(...points);
	if (points.filter(p => p === lowest).length > 1) return { ...round, result: { winner: null, points: 0 } };
	return { ...round, result: winnerTakes(round, round.seats[points.indexOf(lowest)]) };
};

const winnerTakes = (round: EightsRound, winner: number) => ({
	winner,
	points: handPoints(round.seats.filter(pID => pID !== winner).flatMap(pID => round.hands[pID])),
});

const nextTurn = (round: EightsRound): EightsRound => {
	const next = { ...round, turn: seatAfter(round.seats, round.turn), draws: 0, turnsPlayed: round.turnsPlayed + 1 };
	return next.passes >= next.seats.length || next.turnsPlayed >= MAX_TURNS ? lowestHandWins(next) : next;
};

// End the turn without playing: a pass, or a player who is away or out of time.
export const endTurn = (round: EightsRound): EightsRound =>
	nextTurn({ ...round, passes: canDraw(round) ? 0 : round.passes + 1 });

// The move must have come from checkMove.
export const applyMove = (round: EightsRound, move: Move, shuffle: Shuffle): EightsRound => {
	if (move.type === 'pass') return endTurn(round);

	const hand = round.hands[round.turn];
	const withHand = (cards: PlayingCard[]) => ({ ...round, hands: { ...round.hands, [round.turn]: cards }, passes: 0 });
	if (move.type === 'draw') {
		const reshuffle = round.drawPile.length === 0;
		const drawPile = reshuffle ? shuffle([...round.discards]) : [...round.drawPile];
		const drawn = drawPile.pop()!;
		return { ...withHand([...hand, drawn]), drawPile, discards: reshuffle ? [] : round.discards, draws: round.draws + 1 };
	}

	const played: EightsRound = {
		...withHand(hand.filter(card => card !== move.card)),
		discards: [...round.discards, round.top],
		top: move.card,
		suit: move.suit ?? move.card[0] as Suit,
	};
	return played.hands[round.turn].length === 0
		? { ...played, turnsPlayed: round.turnsPlayed + 1, result: winnerTakes(played, round.turn) }
		: nextTurn(played);
};

// Take a player out of a round that's still going. Their cards go under the top card.
export const removeSeat = (round: EightsRound, pID: number): EightsRound => {
	if (!round.seats.includes(pID)) return round;
	const { [pID]: hand, ...hands } = round.hands;
	const next = { ...round, seats: round.seats.filter(seat => seat !== pID), hands, discards: [...round.discards, ...hand], passes: 0 };
	return round.turn === pID ? { ...next, turn: seatAfter(round.seats, pID), draws: 0 } : next;
};
