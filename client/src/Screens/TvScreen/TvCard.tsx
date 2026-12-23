import { plainText } from '@/components/Card/Card';
import { PublicCard } from '@/types';

// TV-sized cards. Card.tsx is built for phones (fixed sizes, drag and drop), so the TV gets its
// own, in the same inks: pink prompt, paper answers. Sizes follow the screen width, and text
// never truncates (DESIGN.md "Long text"): the card grows instead. Card text arrives as HTML
// (entities, the odd tag); it's shown as plain text, since player-made decks reach this screen.

// Answer text steps down as the table fills up, so 20 players' answers fit one 1080p screen.
// `shrink` steps it down further when unusually long answers still don't fit (see Deciding).
const ANSWER_SIZES = [
	'text-[clamp(20px,1.9vw,40px)]',
	'text-[clamp(18px,1.6vw,34px)]',
	'text-[clamp(16px,1.4vw,30px)]',
	'text-[clamp(15px,1.25vw,26px)]',
	'text-[clamp(14px,1.15vw,24px)]',
	'text-[clamp(13px,1.05vw,22px)]',
	'text-[clamp(12px,0.95vw,20px)]',
	'text-[clamp(12px,0.85vw,18px)]',
];
export const MAX_SHRINK = 3;
const answerSize = (count: number, shrink = 0) =>
	ANSWER_SIZES[(count > 12 ? 4 : count > 6 ? 2 : 0) + Math.min(shrink, MAX_SHRINK)];

// 'strip' is a short, wide prompt for judging, which leaves the height to the answers.
export const TvPrompt = ({ card, size }: { card?: PublicCard; size: 'large' | 'small' | 'strip' }) => {
	if (!card?.text) return null;
	const large = size === 'large';
	return (
		<div className={`relative ${large ? 'shrink-0 w-[30vw] min-h-[40vw]' : size === 'strip' ? 'flex-1 min-w-0' : 'shrink-0 w-[22vw] min-h-[12vw]'}`}>
			{card.numAnswers && card.numAnswers > 1 && (
				<span className="absolute -top-[1.2vh] -right-[0.8vw] z-[2] bg-ink text-riso-yellow px-2 py-1 rounded-sm font-mono font-bold text-[clamp(14px,1.1vw,22px)]">
					PICK {card.numAnswers}
				</span>
			)}
			<div className={`h-full min-h-[inherit] flex flex-col justify-between gap-[2vh] rounded-lg bg-pink text-ink shadow-card card-text break-words hyphens-auto ${large ? 'p-[2vw] text-[clamp(28px,2.6vw,52px)]' : 'p-[1.2vw] text-[clamp(18px,1.5vw,30px)]'} leading-[1.15]`}>
				<p className="m-0">{plainText(card.text).replaceAll('_', '__________')}</p>
				{size !== 'strip' && <span className="font-mono font-bold text-[0.45em] tracking-[0.06em] opacity-70" aria-hidden="true">PHUCKING CARDS</span>}
			</div>
		</div>
	);
};

// One player's answer: one card, or a Pick 2/3 as numbered lines on the same card.
const TvCard = ({ cards, number, count, tag, shrink }: { cards: PublicCard[]; number?: number; count: number; tag?: string; shrink?: number }) => (
	<div className={`relative h-full flex flex-col gap-[1vh] rounded-lg bg-paper text-ink shadow-card card-text break-words hyphens-auto p-[1vw] leading-[1.15] ${answerSize(count, shrink)}`}>
		{cards.map((card, i) => (
			<p key={card.id ?? i} className={`m-0 ${i > 0 ? 'pt-[1vh] border-t-2 border-paper-shade' : ''}`}>
				{cards.length > 1 && <span className="font-mono font-bold text-ink-muted mr-2">{i + 1}.</span>}
				{plainText(card.text)}
			</p>
		))}
		{(number !== undefined || tag) && (
			<span className="mt-auto flex justify-between font-mono font-bold text-[clamp(13px,0.9vw,18px)] tracking-[0.06em]">
				<span className="opacity-70">{number !== undefined ? `Nº ${number}` : ''}</span>
				{tag && <span className="bg-error text-ink px-1.5 rounded-sm">{tag}</span>}
			</span>
		)}
	</div>
);

export default TvCard;
