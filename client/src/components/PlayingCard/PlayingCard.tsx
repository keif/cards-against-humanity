import { PlayingCardID, Suit } from '@/types';

export const SUIT_NAMES: Record<Suit, string> = { C: 'clubs', D: 'diamonds', H: 'hearts', S: 'spades' };
const FACES: Record<string, string> = { T: '10', J: 'jack', Q: 'queen', K: 'king', A: 'ace' };

export const suitOf = (card: PlayingCardID) => card[0] as Suit;
export const rankName = (card: PlayingCardID) => FACES[card[1]] ?? card[1];
export const RANKS = [...'23456789TJQKA'];
export const rankPlural = (rank: string) => `${FACES[rank] ?? rank}s`;
export const cardName = (card: PlayingCardID) => `${rankName(card)} of ${SUIT_NAMES[suitOf(card)]}`;

// Drawn rather than typed: phones show the suit characters as colored emoji.
const SUIT_PATHS: Record<Suit, string> = {
	H: 'M12 21C5 15 2 11.5 2 7.8 2 4.9 4.2 3 6.8 3 9 3 11 4.3 12 6.5 13 4.3 15 3 17.2 3 19.8 3 22 4.9 22 7.8 22 11.5 19 15 12 21z',
	D: 'M12 1.5 20 12 12 22.5 4 12z',
	S: 'M12 2C6.5 7 3 10.2 3 13.7 3 16.3 5 18 7.3 18 8.8 18 10.2 17.3 11 16.2 11 18.5 10.3 20.5 8.5 22h7C13.7 20.5 13 18.5 13 16.2 13.8 17.3 15.2 18 16.7 18 19 18 21 16.3 21 13.7 21 10.2 17.5 7 12 2z',
	C: 'M12 2a4.6 4.6 0 0 0-3.9 7A4.6 4.6 0 1 0 11 16c0 2.5-.7 4.5-2.5 6h7C13.7 20.5 13 18.5 13 16a4.6 4.6 0 1 0 2.9-7A4.6 4.6 0 0 0 12 2z',
};

export const SuitIcon = ({ suit, className = '' }: { suit: Suit; className?: string }) => (
	<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}><path d={SUIT_PATHS[suit]} /></svg>
);

// A playing card in ink on paper. Suits are told apart by shape, never by color (DESIGN.md).
const PlayingCard = ({ card, size = 'hand' }: { card: PlayingCardID; size?: 'hand' | 'table' }) => (
	<span className={`flex flex-col justify-between rounded-lg bg-paper text-ink shadow-card ${size === 'table' ? 'w-[104px] h-[146px] p-2.5' : 'w-[76px] h-[108px] p-2'}`}>
		<span className={`font-display font-extrabold leading-none text-left ${size === 'table' ? 'text-[34px]' : 'text-[26px]'}`}>
			{card[1] === 'T' ? '10' : card[1]}
		</span>
		<SuitIcon suit={suitOf(card)} className={`self-end ${size === 'table' ? 'w-16 h-16' : 'w-11 h-11'}`} />
	</span>
);

export default PlayingCard;
