// The rules of Go Fish as plain functions: no sockets, timers or storage. Each returns a new round
// and leaves the one it was given alone. GoFish.ts runs a party with them.
import { DECK, PlayingCard, Shuffle } from '../cards';

export type Rank = string; // the second character of a card: '7', 'T'
export interface Ask { target: number; rank: Rank } // target is a pID

// What the whole table saw. A drawn card is never here, only whether it was the rank asked for.
export interface FishEvent {
	asker: number; // pID
	target: number; // pID
	rank: Rank;
	got: number; // cards handed over; none means go fish
	lucky: boolean; // fished the rank they asked for
	book?: Rank; // laid down because of this ask
	turn: number; // turnsPlayed at the time
}

export interface FishRound {
	seats: number[]; // pIDs in turn order
	hands: { [pID: number]: PlayingCard[] };
	books: { [pID: number]: Rank[] };
	pond: PlayingCard[]; // the next card is the last one
	turn: number; // pID, always of someone who can ask unless the round is over
	turnsPlayed: number;
	log: FishEvent[]; // back to the longest-ago turn in lastTurn
	lastTurn: { [pID: number]: number }; // turnsPlayed during each player's latest finished turn
	drawn: { [pID: number]: PlayingCard }; // each player's latest draw, until they next ask. Private to them
	result?: { winners: number[] }; // set once the round is over; more than one for a tie
}

export const MAX_PLAYERS = 6;
const LATE_HAND = 5;
// Simulated games took 211 turns at most. This ends one where nobody is playing on.
export const MAX_TURNS = 300;

const rankOf = (card: PlayingCard): Rank => card[1];

// The player with the most books wins, and ties share it.
export const finish = (round: FishRound): FishRound => {
	const most = Math.max(...round.seats.map(pID => round.books[pID].length));
	return { ...round, result: { winners: round.seats.filter(pID => round.books[pID].length === most) } };
};

// Give a player cards, and lay down the book if that makes one. Never more than one: they hold
// under four of every rank before, and five cards at most are new.
const give = (round: FishRound, pID: number, cards: PlayingCard[]): FishRound => {
	const hand = [...round.hands[pID], ...cards];
	const book = hand.map(rankOf).find((rank, _i, ranks) => ranks.filter(other => other === rank).length === 4);
	return {
		...round,
		hands: { ...round.hands, [pID]: hand.filter(card => rankOf(card) !== book) },
		books: book ? { ...round.books, [pID]: [...round.books[pID], book] } : round.books,
	};
};

const draw = (round: FishRound): FishRound => {
	const card = round.pond[round.pond.length - 1];
	return give({ ...round, pond: round.pond.slice(0, -1), drawn: { ...round.drawn, [round.turn]: card } }, round.turn, [card]);
};

const nextSeat = (round: FishRound): FishRound => {
	const next = { ...round, turn: round.seats[(round.seats.indexOf(round.turn) + 1) % round.seats.length], turnsPlayed: round.turnsPlayed + 1, lastTurn: { ...round.lastTurn, [round.turn]: round.turnsPlayed } };
	return next.turnsPlayed >= MAX_TURNS ? finish(next) : next;
};

// Move on to someone who can ask. An empty hand draws a card, or is skipped once the pond is
// empty. Someone with nobody to ask is skipped too, which lets the next player draw.
const settle = (from: FishRound): FishRound => {
	let round = from;
	while (!round.result && round.seats.length > 1) {
		if (!round.pond.length && round.seats.every(pID => !round.hands[pID].length)) return finish(round);
		if (!round.hands[round.turn].length && round.pond.length) round = draw(round);
		if (round.hands[round.turn].length && round.seats.some(pID => pID !== round.turn && round.hands[pID].length)) return round;
		round = nextSeat(round);
	}
	return round;
};

export const deal = (seats: number[], first: number, shuffle: Shuffle): FishRound => {
	const pond = shuffle([...DECK]);
	const handSize = seats.length === 2 ? 7 : 5;
	const everyone = <T>(value: () => T) => Object.fromEntries(seats.map(pID => [pID, value()]));
	const hands = everyone(() => pond.splice(0, handSize));
	const empty: FishRound = { seats, hands: everyone(() => []), books: everyone(() => []), pond, turn: first, turnsPlayed: 0, log: [], lastTurn: {}, drawn: {} };
	return settle(seats.reduce((round, pID) => give(round, pID, hands[pID]), empty));
};

// Checks an ask sent by the player whose turn it is. Returns it with only the fields an ask has,
// or why it was refused.
export const checkAsk = (round: FishRound, sent: unknown): Ask | string => {
	const { target, rank } = (sent ?? {}) as { target?: unknown; rank?: unknown };
	if (typeof target !== 'number' || target === round.turn || !round.seats.includes(target)) return 'Choose another player to ask';
	if (!round.hands[target].length) return 'That player has no cards';
	if (typeof rank !== 'string' || !round.hands[round.turn].some(card => rankOf(card) === rank)) return 'Ask for a rank you hold';
	return { target, rank };
};

// End the turn without an ask: a player who is away or out of time.
export const endTurn = (round: FishRound): FishRound => settle(nextSeat(round));

// The ask must have come from checkAsk.
export const applyAsk = (round: FishRound, { target, rank }: Ask): FishRound => {
	const asker = round.turn;
	const { [asker]: _seen, ...drawn } = round.drawn;
	const got = round.hands[target].filter(card => rankOf(card) === rank);
	const asked: FishRound = { ...round, drawn };

	let next = asked;
	if (got.length) {
		next = give({ ...asked, hands: { ...round.hands, [target]: round.hands[target].filter(card => rankOf(card) !== rank) } }, asker, got);
	} else if (round.pond.length) {
		next = draw(asked);
	}
	const lucky = !got.length && !!next.drawn[asker] && rankOf(next.drawn[asker]) === rank;
	const book = next.books[asker][round.books[asker].length];
	const event: FishEvent = { asker, target, rank, got: got.length, lucky, ...(book && { book }), turn: round.turnsPlayed };

	next = { ...next, log: [...round.log, event] };
	next = got.length || lucky ? settle(next) : endTurn(next);
	const oldest = Math.min(...next.seats.map(pID => next.lastTurn[pID] ?? 0));
	return { ...next, log: next.log.filter(({ turn }) => turn >= oldest) };
};

// Deal in someone who joined late, last in turn order. With too few cards left, they wait for the
// next game.
export const addSeat = (round: FishRound, pID: number): FishRound => {
	if (round.pond.length < LATE_HAND) return round;
	return give({
		...round,
		seats: [...round.seats, pID],
		hands: { ...round.hands, [pID]: [] },
		books: { ...round.books, [pID]: [] },
		lastTurn: { ...round.lastTurn, [pID]: round.turnsPlayed }, // asks from now on
		pond: round.pond.slice(0, -LATE_HAND),
	}, pID, round.pond.slice(-LATE_HAND));
};

// Take a player out of a round that's still going. Their hand goes back in the pond.
export const removeSeat = (round: FishRound, pID: number, shuffle: Shuffle): FishRound => {
	if (!round.seats.includes(pID)) return round;
	const { turn } = round.turn === pID ? nextSeat(round) : round;
	const { [pID]: hand, ...hands } = round.hands;
	const { [pID]: _books, ...books } = round.books;
	const { [pID]: _card, ...drawn } = round.drawn;
	const { [pID]: _turn, ...lastTurn } = round.lastTurn;
	return settle({
		...round,
		seats: round.seats.filter(seat => seat !== pID),
		hands,
		books,
		drawn,
		lastTurn,
		turn,
		pond: shuffle([...round.pond, ...hand]),
		log: round.log.filter(({ asker, target }) => asker !== pID && target !== pID),
	});
};
