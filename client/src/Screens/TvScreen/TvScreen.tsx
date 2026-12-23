import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { watchParty } from '@/api';
import { ROUTE_PARAM } from '@/App';
import { ELIMINATION_VOTING, HAIKU_CARD_ID, JUDGE_SELECTING, VIEWING_WINNER } from '@/constants/constants';
import { gameOverHeadline } from '@/Screens/PlayerSelectionScreen/PlayerSelectionScreen';
import { PublicCard, PublicGameState, PublicRoundState } from '@/types';
import TvCard, { MAX_SHRINK, TvPrompt } from './TvCard';

// The address phones join at, without the scheme: read off a TV across the room.
const joinAddress = () => `${window.location.host}/join`;

// Keeps a laptop or tablet driving the TV from sleeping mid-game. Browsers drop the lock when
// the page is hidden, so it's asked for again whenever the page comes back.
const useWakeLock = () => {
	useEffect(() => {
		let lock: WakeLockSentinel | undefined;
		let closed = false;
		const request = () => {
			if (document.visibilityState !== 'visible') return;
			// Granted after the page closed: let it go at once.
			navigator.wakeLock?.request('screen').then(l => { if (closed) l.release().catch(() => {}); else lock = l; }).catch(() => {});
		};
		request();
		document.addEventListener('visibilitychange', request);
		return () => {
			closed = true;
			document.removeEventListener('visibilitychange', request);
			lock?.release().catch(() => {});
		};
	}, []);
};

// A local countdown from the server's seconds left, restarted with every update.
const useCountdown = (round: PublicRoundState | null) => {
	const [left, setLeft] = useState(0);
	useEffect(() => {
		setLeft(round?.timeLeft ?? 0);
		if (!round?.timeLeft) return;
		const timer = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000);
		return () => clearInterval(timer);
	}, [round]);
	return left;
};

// Each player's answer, ordered by its first card's ID as phones order them, so "Nº 3" on the
// TV is the third answer on every phone (see PlayerSelectionScreen's groupCardsByPlayerStructured).
const groupAnswers = (answers: PublicCard[]): PublicCard[][] => {
	const groups = new Map<number, PublicCard[]>();
	answers.forEach((card, i) => {
		const key = card.owner?.pID ?? -(i + 1);
		groups.set(key, [...(groups.get(key) ?? []), card]);
	});
	return [...groups.values()].sort((a, b) => (a[0].id ?? 0) - (b[0].id ?? 0));
};

const Label = ({ children, tone = 'yellow' }: { children: React.ReactNode; tone?: 'yellow' | 'error' }) => (
	<span className={`shrink-0 font-mono font-bold text-[clamp(14px,1.1vw,22px)] ${tone === 'error' ? 'bg-error' : 'bg-riso-yellow'} text-ink px-2 py-0.5 rounded-sm`}>{children}</span>
);

const Header = ({ partyCode, round }: { partyCode: string; round: PublicRoundState | null }) => (
	<header className="flex items-baseline justify-between gap-8 px-[3vw] pt-[2.5vh] text-[clamp(18px,1.6vw,32px)]">
		<span className="font-display-tight font-extrabold text-paper">
			{round ? (round.QCard?.id === HAIKU_CARD_ID ? 'Final round' : `Round ${round.roundNum}`) : 'Phucking Cards'}
		</span>
		<span className="text-muted">
			Join at <strong className="text-paper">{joinAddress()}</strong> with code{' '}
			<strong className="font-mono text-paper tracking-[0.1em]">{partyCode}</strong>
		</span>
	</header>
);

const Scores = ({ round, highlight }: { round: PublicRoundState; highlight?: string[] }) => {
	const sorted = [...round.playerScores].sort((a, b) => b.score - a.score || a.pID - b.pID);
	return (
		<ol className="m-0 p-0 list-none columns-2 gap-[2vw] text-[clamp(16px,1.5vw,30px)]">
			{sorted.map(p => (
				<li key={p.pID} className={`flex justify-between gap-4 py-[0.6vh] border-b border-table-line break-inside-avoid ${highlight?.includes(p.name) ? 'text-riso-yellow font-bold' : 'text-paper'}`}>
					<span className="min-w-0 break-words">{p.name}</span>
					<span className="font-mono font-bold">{p.score}</span>
				</li>
			))}
		</ol>
	);
};

const Lobby = ({ partyCode, state }: { partyCode: string; state: PublicGameState }) => {
	const needed = Math.max(0, 3 - state.players.length);
	return (
		<div className="flex-1 grid grid-cols-[3fr_2fr] gap-[4vw] px-[5vw] py-[6vh] items-center">
			<div>
				<p className="m-0 text-[clamp(22px,2.2vw,44px)] text-muted">
					Go to <strong className="text-paper">{joinAddress()}</strong> and enter
				</p>
				<p className="m-0 font-mono font-bold text-paper tracking-[0.12em] leading-none text-[clamp(72px,9vw,200px)] break-all" aria-label={`Party code ${partyCode.split('').join(' ')}`}>
					{partyCode}
				</p>
				<p className="m-0 mt-[3vh] text-[clamp(20px,1.9vw,38px)] text-paper">
					{needed > 0
						? `Waiting for ${needed} more ${needed === 1 ? 'player' : 'players'}. You need at least 3 to play.`
						: state.hostName ? `${state.hostName} can start the game.` : 'Ready to start.'}
				</p>
				{state.notice && <p className="m-0 mt-[2vh] flex items-start gap-3 text-[clamp(18px,1.5vw,30px)] text-paper"><Label>HEADS UP</Label>{state.notice}</p>}
			</div>
			<div className="self-stretch bg-table-raised border border-table-line rounded-lg p-[2vw]">
				<h2 className="m-0 mb-[2vh] font-display-tight text-[clamp(24px,2.4vw,48px)] text-paper">
					{state.players.length === 0 ? 'Nobody has joined yet' : `${state.players.length} joined`}
				</h2>
				<ul className="m-0 p-0 list-none columns-2 gap-[2vw] text-[clamp(18px,1.8vw,36px)] text-paper">
					{state.players.map((name, i) => <li key={`${name}-${i}`} className="py-[0.5vh] break-words break-inside-avoid">{name}</li>)}
				</ul>
				{state.deckTitle && <p className="m-0 mt-[2vh] text-[clamp(16px,1.4vw,28px)] text-muted break-words">Playing <strong className="text-paper">{state.deckTitle}</strong></p>}
			</div>
		</div>
	);
};

// Before judging: the prompt, who's judging, the countdown and how many answers are in.
const Playing = ({ round, left }: { round: PublicRoundState; left: number }) => {
	const voting = round.enabledRules.godIsDead || round.enabledRules.survivalOfTheFittest;
	const answered = round.answers.length;
	return (
		<div className="flex-1 grid grid-cols-[auto_1fr] gap-[5vw] px-[5vw] py-[5vh] items-center">
			<TvPrompt card={round.QCard} size="large" />
			<div className="text-paper">
				<p className="m-0 font-display-tight text-[clamp(32px,3.6vw,72px)] leading-[1.05]">
					{voting ? 'Everyone plays, then everyone votes.' : `${round.judgeName} is judging.`}
				</p>
				<p className="m-0 mt-[3vh] font-mono font-bold text-[clamp(40px,5vw,100px)] leading-none" aria-label={`${answered} of ${round.answersExpected} answers in`}>
					{answered}<span className="text-muted"> / {round.answersExpected}</span>
				</p>
				<p className="m-0 text-[clamp(18px,1.6vw,32px)] text-muted">answers in</p>
				<div className="mt-[3vh] flex flex-wrap gap-[0.8vw]" aria-hidden="true">
					{Array.from({ length: round.answersExpected }, (_, i) => (
						<span key={i} className={`w-[2.6vw] h-[3.4vw] rounded-md ${i < answered ? 'bg-paper' : 'border-2 border-dashed border-table-line'}`} />
					))}
				</div>
				{left > 0 && <p className="m-0 mt-[3vh] font-mono font-bold text-[clamp(24px,2.4vw,48px)]">{left}s left</p>}
			</div>
		</div>
	);
};

// Judging or voting: every answer, numbered, with nobody's name on it.
const Deciding = ({ round, left }: { round: PublicRoundState; left: number }) => {
	const groups = groupAnswers(round.answers);
	const eliminated = new Set(round.eliminatedCards ?? []);
	// Nothing scrolls on a TV: if the answers run off the bottom, step the text down until they fit.
	const list = useRef<HTMLOListElement>(null);
	const [shrink, setShrink] = useState(0);
	// A new window size (moved to another screen, browser resized) fits from scratch. A counter,
	// not setShrink(0): that changes nothing when nothing had shrunk, so nothing would re-measure.
	const [resized, setResized] = useState(0);
	useEffect(() => {
		const refit = () => setResized(n => n + 1);
		window.addEventListener('resize', refit);
		return () => window.removeEventListener('resize', refit);
	}, []);
	useLayoutEffect(() => setShrink(0), [round.roundNum, round.answers.length, resized]);
	useLayoutEffect(() => {
		const bottom = list.current?.getBoundingClientRect().bottom ?? 0;
		if (bottom > window.innerHeight && shrink < MAX_SHRINK) setShrink(shrink + 1);
	});
	const status = round.roundState === ELIMINATION_VOTING
		? `Vote out the worst answer${round.eliminationRound ? `, round ${round.eliminationRound}` : ''}.`
		: round.enabledRules.godIsDead ? 'Everyone votes for the best answer.' : `${round.judgeName} is picking a winner.`;
	return (
		<div className="flex-1 flex flex-col gap-[3vh] px-[4vw] py-[3vh] min-h-0">
			<div className="flex items-start gap-[3vw]">
				<TvPrompt card={round.QCard} size="strip" />
				<div className="shrink-0 w-[30vw] text-paper">
					<p className="m-0 font-display-tight text-[clamp(28px,3vw,60px)] leading-[1.05]">{status}</p>
					{left > 0 && <p className="m-0 mt-[1.5vh] font-mono font-bold text-[clamp(22px,2vw,40px)]">{left}s left</p>}
				</div>
			</div>
			<ol ref={list} className={`m-0 p-0 list-none grid gap-[1vw] ${groups.length > 12 ? 'grid-cols-5' : groups.length > 6 ? 'grid-cols-4' : 'grid-cols-3'}`}>
				{groups.map((cards, i) => {
					const out = cards.some(card => card.id !== undefined && eliminated.has(card.id));
					return (
						<li key={cards[0].id ?? i} className={out ? 'opacity-40' : undefined} aria-label={out ? `Answer ${i + 1}, voted out` : `Answer ${i + 1}`}>
							<TvCard cards={cards} number={i + 1} count={groups.length} tag={out ? 'OUT' : undefined} shrink={shrink} />
						</li>
					);
				})}
			</ol>
		</div>
	);
};

const Winner = ({ round }: { round: PublicRoundState }) => {
	const over = round.gameWinners;
	return (
		<div className="flex-1 grid grid-cols-[3fr_2fr] gap-[4vw] px-[5vw] py-[4vh] items-start">
			<div className="flex flex-col gap-[3vh]">
				<TvPrompt card={round.QCard} size="small" />
				{/* A round can end with nobody winning (the judge left, or no haikus came in). */}
				{round.winningCards?.length ? (
					<div className="relative self-start">
						<div className="animate-register">
							<TvCard cards={round.winningCards} count={1} />
						</div>
						<span className="absolute -top-[5.5vh] right-0 font-mono font-bold text-[clamp(20px,2vw,40px)] bg-riso-yellow text-ink px-3 py-1 rounded-sm animate-stamp [animation-delay:420ms] [animation-fill-mode:both]">WINNER</span>
					</div>
				) : null}
				<p className="m-0 font-display-tight text-[clamp(36px,4vw,80px)] text-paper leading-[1.05]">
					{round.winner ? `${round.winner} wins the round.` : 'Nobody won this round.'}
				</p>
			</div>
			<div className="text-paper">
				{over ? (
					<>
						<h2 className="m-0 font-display-tight text-[clamp(36px,4vw,80px)] leading-[1.05]">{gameOverHeadline(over)}</h2>
						<p className="m-0 mt-[1vh] mb-[3vh] text-[clamp(18px,1.6vw,32px)] text-muted">
							{round.hostName ? `${round.hostName} can start a new game.` : 'Game over.'}
						</p>
					</>
				) : (
					<h2 className="m-0 mb-[2vh] font-display-tight text-[clamp(24px,2.4vw,48px)]">Scores <span className="text-muted font-sans text-[0.6em]">first to {round.winningScore}</span></h2>
				)}
				{round.rankings && round.rankings.length > 1 && (
					<ol className="m-0 mb-[3vh] pl-[1.5em] text-[clamp(16px,1.5vw,30px)]">
						{round.rankings.map(r => <li key={r.name} className="py-[0.4vh]">{r.name} <span className="font-mono text-muted">+{r.points}</span></li>)}
					</ol>
				)}
				<Scores round={round} highlight={over ?? (round.winner ? [round.winner] : [])} />
			</div>
		</div>
	);
};

const TvScreen = () => {
	const { partyCode = '' } = useParams<ROUTE_PARAM>();
	const [state, setState] = useState<PublicGameState | null>(null);
	useWakeLock();

	useEffect(() => {
		document.title = 'TV | Phucking Cards';
		return watchParty(partyCode, setState);
	}, [partyCode]);

	const round = state?.round ?? null;
	const left = useCountdown(round);

	let body: React.ReactNode;
	if (!state) {
		body = <p className="m-auto text-[clamp(24px,2.4vw,48px)] text-muted">Finding the party…</p>;
	} else if (!state.exists) {
		body = (
			<p role="alert" className="m-auto flex items-center gap-4 text-[clamp(24px,2.4vw,48px)] text-paper">
				<Label tone="error">NOPE</Label>
				<span>No party with the code <span className="font-mono font-bold">{partyCode}</span>.</span>
			</p>
		);
	} else if (!round) {
		body = <Lobby partyCode={partyCode} state={state} />;
	} else if (round.roundState === VIEWING_WINNER) {
		body = <Winner round={round} />;
	} else if (round.roundState === JUDGE_SELECTING || round.roundState === ELIMINATION_VOTING) {
		body = <Deciding round={round} left={left} />;
	} else {
		body = <Playing round={round} left={left} />;
	}

	return (
		<main className="flex flex-col min-h-screen h-screen overflow-hidden bg-table">
			<Header partyCode={partyCode} round={round} />
			{round?.notice && round.roundState !== VIEWING_WINNER && (
				<p role="status" className="m-0 mx-[3vw] mt-[2vh] flex items-start gap-3 text-[clamp(18px,1.5vw,30px)] text-paper"><Label>HEADS UP</Label>{round.notice}</p>
			)}
			{body}
		</main>
	);
};

export default TvScreen;
