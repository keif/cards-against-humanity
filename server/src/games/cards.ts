// A standard 52-card deck, for games played with one.

export const SUITS = ['C', 'D', 'H', 'S'] as const;
export type Suit = typeof SUITS[number];
export type PlayingCard = string; // suit then rank: 'H8', 'ST'
export const DECK: readonly PlayingCard[] = SUITS.flatMap(suit => [...'23456789TJQKA'].map(rank => suit + rank));

export type Shuffle = (cards: PlayingCard[]) => PlayingCard[]; // passed to the rules so tests control it
