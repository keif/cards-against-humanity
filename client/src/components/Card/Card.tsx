// external imports
import { useState } from "react";
import { COMMUNITY_PACK, CUSTOM_DECK, SITE_NAME } from "@/constants/constants";
import { ItemTypes } from "@/types";
import { useDrag } from "react-dnd";


export type CardType = "Q" | "A" | "Title" | "placeholder" | "Link";
export const Q: CardType = "Q";
export const A: CardType = "A";
export const TITLE: CardType = "Title";
export const PLACEHOLDER: CardType = "placeholder";
export const LINK: CardType = "Link";

// Card text is stored as HTML (tags and entities like &trade;). DOMParser decodes it to
// plain text for labels without running scripts or loading resources.
export const plainText = (html?: string): string =>
	html ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '' : '';

// Card print number shown in the footer ("Nº 0412"), per DESIGN.md.
// Negative ids are internal cards (the Happy Ending haiku) with no print number.
const printNumber = (id?: number) => (id === undefined || id < 0 ? '' : `Nº ${String(id).padStart(4, '0')}`);

/**
 * Tailwind text-size classes for an answer card, based on how long its text is.
 * DESIGN.md: card copy never truncates. Base size is 20px (17px under 380px wide),
 * stepping down for long answers so they fit a 128x154 card.
 * Deck lengths: median 21 chars, p90 54, p95 69, p99 94, max 129.
 */
export const answerTextSize = (text?: string): string => {
	// Thresholds measured against every answer card in the deck at Bricolage opsz 18:
	// on phones 17px overflows from 58 chars, 14px fits everything up to 105, 12px fits the rest.
	// Raw length (markup included) errs toward the smaller size.
	const length = text?.length ?? 0;
	if (length > 105) return 'text-[17px] leading-[1.15] max-[380px]:text-[12px]';
	if (length > 57) return 'text-[20px] leading-[1.15] max-[380px]:text-[14px]';
	return 'text-[20px] leading-[1.18] max-[380px]:text-[17px] max-[380px]:leading-[1.15]';
};

/**
 * Tailwind text-size classes for a prompt card. Measured against every prompt in the deck
 * (blanks expanded, Bricolage, 4px clear of the footer): on phones 17px overflows from 79
 * chars, 15px from 103, 14px from 131; on desktop 20px overflows from 131.
 */
export const questionTextSize = (text: string): string => {
	if (text.length > 130) return 'text-[18px] leading-[1.15] max-[380px]:text-[13px]';
	if (text.length > 102) return 'text-[20px] leading-[1.15] max-[380px]:text-[14px]';
	if (text.length > 78) return 'text-[20px] leading-[1.15] max-[380px]:text-[15px]';
	return 'text-[20px] leading-[1.18] max-[380px]:text-[17px] max-[380px]:leading-[1.15]';
};

// shortLabel replaces label below 380px, where the 144px prompt card can't fit "PHUCKING CARDS" and a number on one line.
const CardFoot = ({ id, label = 'PC', shortLabel }: { id?: number; label?: string; shortLabel?: string }) => (
	<span className="flex justify-between items-baseline font-mono font-bold text-[11px] max-[380px]:text-[10px] tracking-[0.06em] opacity-70" aria-hidden="true">
		{shortLabel ? (
			<>
				<span className="max-[380px]:hidden">{label}</span>
				<span className="hidden max-[380px]:inline">{shortLabel}</span>
			</>
		) : (
			<span>{label}</span>
		)}
		<span>{printNumber(id)}</span>
	</span>
);

// Names where a player-written card came from; house cards get the given label. Below 380px the
// cards can't fit "COMMUNITY" beside a six-digit number. A custom deck's ids are made up for each
// game, so they aren't printed.
const PackFoot = ({ expansion, id, ...house }: { expansion?: string; id?: number; label?: string; shortLabel?: string }) => {
	if (expansion === CUSTOM_DECK) return <CardFoot label="CUSTOM" />;
	if (expansion === COMMUNITY_PACK) return <CardFoot id={id} label="COMMUNITY" shortLabel="CMTY" />;
	return <CardFoot id={id} {...house} />;
};

/**
 * Invite-code size by length, so codes stay on one line where possible.
 * Atkinson Hyperlegible Mono is 0.63em per character; the code has 148px on desktop and 100px below 380px.
 * Codes over 8 characters (up to the server's 20) drop to the small size and wrap.
 */
export const inviteCodeSize = (code: string): string => {
	if (code.length <= 5) return 'text-[28px] max-[380px]:text-[22px] tracking-[0.14em]';
	if (code.length <= 8) return 'text-[24px] max-[380px]:text-[16px] tracking-[0.1em]';
	return 'text-[18px] max-[380px]:text-[15px] tracking-[0.06em]';
};

export interface CardProps {
	cardType: CardType;
	className?: string;
	disableDrag?: boolean;
	expansion?: string;
	id?: number;
	index?: number;
	isSelected?: boolean;
	link?: string;
	numAnswers?: number;
	onClick?: (id: number) => void;
	onDiscard?: (id: number) => void;
	owner?: {
		name?: string;
		pID: number;
	}
	status?: string;
	style?: React.CSSProperties;
	text?: string;
}

const Card = ({ cardType, className, disableDrag, expansion, id, isSelected, link, numAnswers, onClick, onDiscard, status, style, text }: CardProps) => {
	const [copied, setCopied] = useState(false);

	const handleCopyLink = async () => {
		try {
			await navigator.clipboard.writeText(window.location.href);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch (err) {
			console.error('Failed to copy:', err);
		}
	};

	if (cardType === "Q" && text) {
		const formattedText = text.replaceAll("_", "__________");
		return (
			<div data-qa="card" className="relative inline-block">
				{numAnswers && numAnswers > 1 && (
					<div className="absolute -top-2.5 -right-2 bg-ink text-riso-yellow px-2 py-1 rounded-sm font-mono text-xs font-bold z-[3]">
						PICK {numAnswers}
					</div>
				)}
				<div className={`w-[200px] h-[275px] max-[380px]:w-[144px] max-[380px]:h-[198px] card-text ${questionTextSize(formattedText)} hyphens-auto [hyphenate-limit-chars:10_4_4] rounded-lg p-4 max-[380px]:p-[11px] break-words relative z-[1] select-none bg-pink text-ink shadow-card flex flex-col justify-between ${className}`}>
					<p className="m-0" dangerouslySetInnerHTML={{ __html: formattedText }} />
					<PackFoot expansion={expansion} id={id} label="PHUCKING CARDS" shortLabel="PC" />
				</div>
				{
					status &&
					<div className={`bg-paper text-ink rounded-b-lg -mt-2 pt-2 h-[38px] max-[380px]:w-[136px] w-[188px] mx-auto text-center font-mono font-bold text-sm max-[380px]:text-xs leading-[30px] z-0 relative ${className}`}>
						<span>{status}</span>
					</div>
				}
			</div>
		);
	} else if (cardType === TITLE) {
		return (
			<div className={`w-60 h-[330px] max-[380px]:w-48 max-[380px]:h-[264px] rounded-lg p-5 relative z-[1] select-none bg-pink text-ink flex flex-col justify-between mx-auto mt-6 -rotate-3 shadow-[-6px_5px_0_rgba(0,120,191,0.55)] ${className}`}>
				<h3 className="m-0 font-display-tight text-[44px] max-[380px]:text-[36px] leading-[0.95]">{SITE_NAME}</h3>
				<CardFoot label="PHUCKING CARDS" />
			</div>
		);
	} else if (cardType === PLACEHOLDER) {
		return (
			<div className={`w-40 h-[220px] max-[380px]:w-28 max-[380px]:h-[154px] card-text text-[20px] max-[380px]:text-[15px] rounded-lg p-3 break-words relative z-[1] select-none bg-transparent border-[3px] border-dashed border-muted text-muted flex items-center justify-center text-center leading-none ${className}`}>
				Drop Card Here
			</div>
		);
	} else if (cardType === LINK && link) {
		// Extract party code from URL (last segment)
		const partyCode = window.location.pathname.split('/').filter(Boolean).pop() || '';

		return (
			<div className={`w-60 h-[330px] max-[380px]:w-48 max-[380px]:h-[264px] rounded-lg p-5 relative z-[1] select-none bg-paper text-ink flex flex-col mx-auto mt-6 -rotate-2 shadow-card ${className}`}>
				<h3 className="m-0 card-text text-[26px] max-[380px]:text-[21px] leading-[1.1]">Invite friends with this party code:</h3>
				<button
					type="button"
					className={`mt-auto mb-2 min-h-[48px] flex items-center gap-2 justify-center font-mono font-bold ${inviteCodeSize(partyCode)} bg-table text-paper rounded-lg px-3 py-2 border-0 cursor-pointer`}
					onClick={handleCopyLink}
					title="Click to copy invite link"
					aria-label={`Copy invite link for party ${partyCode}`}
				>
					{/* Codes can be up to 20 chars (server limit): long ones shrink and wrap instead of overflowing. */}
					<span className="min-w-0 break-all">{partyCode}</span>
					{copied ? (
						<svg className="shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#3DDC84" strokeWidth="3" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
							<polyline points="20 6 9 17 4 12"></polyline>
						</svg>
					) : (
						<svg className="shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
							<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
							<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
						</svg>
					)}
				</button>
				<p className="m-0 text-sm font-bold text-center text-ink-muted min-h-[20px]" aria-live="polite">
					{copied ? 'Link copied. Paste it in the group chat.' : 'Tap the code to copy the invite link.'}
				</p>
			</div>
		)
	} else {
		const [{ isDragging }, drag] = useDrag({
			type: ItemTypes.CARD,
			item: { id: id },
			collect: monitor => ({
				isDragging: !!monitor.isDragging(),
			}),
			canDrag: () => !disableDrag,
		});

		const handleClick = () => {
			if (onClick && id !== undefined) {
				onClick(id);
			}
		};

		const handleDiscard = (e: React.MouseEvent) => {
			e.stopPropagation(); // Prevent onClick from firing
			if (onDiscard && id !== undefined) {
				onDiscard(id);
			}
		};

		const cursorStyle = disableDrag ? 'default' : (onClick ? 'pointer' : 'move');
		const opacityValue = isDragging ? 0.5 : 1;

		return (
			<div
				className={`w-44 h-[220px] max-[380px]:w-32 max-[380px]:h-[154px] card-text ${answerTextSize(text)} hyphens-auto [hyphenate-limit-chars:10_4_4] rounded-lg p-3 max-[380px]:p-2.5 break-words relative z-[1] select-none bg-paper text-ink shadow-card flex flex-col justify-between transition-transform duration-[180ms] ease-out-expo ${isSelected ? 'outline outline-[3px] outline-pink outline-offset-[3px] -translate-y-3.5' : ''} ${className}`}
				ref={disableDrag ? undefined : drag}
				onClick={handleClick}
				data-qa="card"
				style={{
					cursor: cursorStyle,
					opacity: opacityValue,
					...style
				}}
			>
				{onDiscard && (
					<button
						onClick={handleDiscard}
						// Hangs off the corner (the hand's 20px top padding fits it); a float in the text keeps the first line clear of it.
						className="absolute -top-1.5 -right-1.5 w-8 h-8 bg-error text-ink rounded-full shadow-card flex items-center justify-center text-base font-bold cursor-pointer border-0 z-10"
						title="Discard this card (Never Have I Ever)"
						// Name the card so screen-reader users can tell ten identical buttons apart.
						aria-label={`Discard "${plainText(text)}"`}
					>
						×
					</button>
				)}
				<div>
					{/* The discard button reaches 14px into the text area; this keeps the first line out from under it. */}
					{onDiscard && <span className="float-right w-4 h-4" aria-hidden="true" />}
					<p className="m-0" dangerouslySetInnerHTML={{ __html: text || '' }} />
				</div>
				<PackFoot expansion={expansion} id={id} />
			</div>
		);
	}
}

export default Card;
