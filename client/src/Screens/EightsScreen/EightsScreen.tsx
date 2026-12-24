import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { eightsMove, eightsNextRound, leaveParty, onServerError, removePlayer, restartGame, watchEights } from '@/api';
import { ROUTE_PARAM } from '@/App';
import Button from '@/components/Button/Button';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import HeaderMenu from '@/components/HeaderMenu/HeaderMenu';
import Scoreboard from '@/components/Scoreboard/Scoreboard';
import { Table } from '@/components/Table/Table';
import { EightsMove, EightsState, GAMES, PlayingCardID, Suit } from '@/types';
import { useCountdown } from '@/utils/useCountdown';
import PlayingCard, { cardName, rankName, SUIT_NAMES, SuitIcon } from './PlayingCard';

const SUITS = Object.keys(SUIT_NAMES) as Suit[];
const { minPlayers } = GAMES.crazyEights;
const isEight = (card: PlayingCardID) => card[1] === '8';

const secondary = 'inline-flex items-center justify-center gap-2 min-h-[52px] px-4 font-bold text-[17px] rounded-lg cursor-pointer transition-transform duration-100 active:translate-y-0.5 disabled:opacity-45 disabled:cursor-not-allowed disabled:active:translate-y-0';
const paperButton = `${secondary} bg-paper text-ink border-0 hover:bg-paper-shade`;
const ghostButton = `${secondary} bg-transparent text-paper border-2 border-table-line hover:border-muted`;

const nameOf = (state: EightsState, pID: number | null) => state.players.find(player => player.pID === pID)?.name;

const toMatch = ({ topCard, suit }: EightsState): string => {
	if (isEight(topCard)) return `Match ${SUIT_NAMES[suit]}`;
	const rank = rankName(topCard);
	return `Match ${SUIT_NAMES[suit]} or ${rank === 'ace' ? 'an' : 'a'} ${rank}`;
};

// Whose move it is, in words.
const statusLine = (state: EightsState): string => {
	const { legal, players, me, turn } = state;
	if (turn === me) {
		if (legal.cards.length > 0) return `Your turn. ${toMatch(state)}.`;
		return legal.draw ? 'Nothing to play. Draw a card.' : 'Nothing to play. Pass your turn.';
	}
	const waiting = `Waiting for ${nameOf(state, turn)} to play.`;
	return players.find(player => player.pID === me)?.inRound ? waiting : `You're in from the next round. ${waiting}`;
};

const resultLine = (state: EightsState): string => {
	const { winner, points } = state.result!;
	if (state.gameWinner !== null) return `${nameOf(state, state.gameWinner)} wins the game!`;
	if (winner === null) return 'Nobody went out, and the lowest hands tied. No points.';
	const player = state.players.find(({ pID }) => pID === winner);
	if (!player) return 'The round is over.'; // the host has removed them since
	return player.cardCount === 0 ? `${player.name} went out for ${points} points.` : `${player.name} had the lowest hand, for ${points} points.`;
};

const Notice = ({ label, tone, role, children }: { label: string; tone: string; role: 'alert' | 'status'; children: string }) => (
	<p role={role} className="m-0 px-4 pt-3 flex items-start justify-center gap-2 text-paper">
		<span className={`shrink-0 font-mono font-bold text-xs text-ink px-1.5 py-0.5 rounded-sm ${tone}`}>{label}</span>
		<span className="min-w-0 break-words">{children}</span>
	</p>
);

const EightsScreen = () => {
	const { partyCode = '' } = useParams<ROUTE_PARAM>();
	const navigate = useNavigate();
	const [state, setState] = useState<EightsState | null>(null);
	const [selected, setSelected] = useState<PlayingCardID | null>(null);
	const [refusal, setRefusal] = useState<string | null>(null); // why the last action didn't happen
	const [scoreboardOpen, setScoreboardOpen] = useState(false);
	const [removingID, setRemovingID] = useState<number | null>(null); // who the host is being asked to confirm
	const closeRemoveDialog = useCallback(() => setRemovingID(null), []);
	const timeLeft = useCountdown(state);

	useEffect(() => {
		const stopWatching = watchEights(partyCode, next => {
			// No round for this player: the lobby knows why, and sends them to the right game.
			if (!next) return navigate(`/join/${partyCode}`, { replace: true });
			setRefusal(null);
			setState(next);
			// Or a card dealt again later would arrive selected, and one tap would play it.
			setSelected(card => card && !next.result && next.turn === next.me && next.hand.includes(card) ? card : null);
		});
		const stopErrors = onServerError(setRefusal);
		return () => {
			stopWatching();
			stopErrors();
			leaveParty(partyCode);
		};
	}, [partyCode, navigate]);

	// On a phone the hand runs off the side. A drawn card joins the end, so show that; otherwise
	// make sure a card that can be played is in view.
	const handRef = useRef<HTMLUListElement>(null);
	const lastHandSize = useRef(0);
	useEffect(() => {
		const cards = handRef.current;
		const drew = cards?.children.length === lastHandSize.current + 1;
		const card = drew ? cards.lastElementChild : cards?.querySelector('[aria-disabled=false]');
		card?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
		lastHandSize.current = cards?.children.length ?? 0;
	}, [state?.moveNum]);

	if (!state) return <Table><p role="status" className="m-0 py-16 text-center text-muted">Getting your cards…</p></Table>;

	const { hand, legal, me, players, result } = state;
	const myTurn = !result && state.turn === me;
	const mine = players.find(player => player.pID === me);
	const gameOver = state.gameWinner !== null;
	const chosen = selected && legal.cards.includes(selected) ? selected : null;
	const needsSuit = chosen !== null && isEight(chosen) && hand.length > 1; // nobody follows the last card

	const move = (sent: EightsMove) => {
		setRefusal(null);
		eightsMove(partyCode, state.moveNum, sent);
	};
	const tapCard = (card: PlayingCardID) => {
		if (!legal.cards.includes(card)) return;
		if (card !== chosen) setSelected(card);
		else if (needsSuit) setSelected(null); // back to Draw or Pass
		else move({ type: 'play', card });
	};

	// Not once the game is over: taking out the winner would undo the result.
	const canRemove = state.isHost && !gameOver;
	const removing = canRemove ? players.find(player => player.pID === removingID) : undefined;

	// Kept with the hand, which stays on screen when a big table has to scroll.
	const notices = (
		<>
			{state.notice && <Notice label="HEADS UP" tone="bg-riso-yellow" role="status">{state.notice}</Notice>}
			{refusal && <Notice label="NOPE" tone="bg-error" role="alert">{refusal}</Notice>}
		</>
	);

	return (
		<Table>
			{removing && (
				<ConfirmDialog
					title={`Remove ${removing.name}?`}
					message={players.length <= minPlayers
						? `They can't rejoin this party. That leaves fewer than ${minPlayers} players, so everyone goes back to the lobby. Scores are saved.`
						: 'They can\'t rejoin this party. The game goes on without them.'}
					confirmLabel="Remove them"
					onConfirm={() => { setRefusal(null); removePlayer(partyCode, removing.pID, setRefusal); closeRemoveDialog(); }}
					onCancel={closeRemoveDialog}
				/>
			)}
			<div className="flex flex-col min-h-screen">
				<HeaderMenu
					text={`Round ${state.roundNum}`}
					timeLeft={timeLeft}
					playerName={mine?.name}
					playerScore={mine?.score}
					onScoreClick={() => setScoreboardOpen(!scoreboardOpen)}
				/>
				<Scoreboard
					playerScores={players}
					currentPlayerName={mine?.name}
					isOpen={scoreboardOpen}
					onClose={() => setScoreboardOpen(false)}
					currentPlayerID={me}
					onRemove={canRemove ? setRemovingID : undefined}
				/>

				<section className="flex-1 flex flex-col items-center justify-evenly gap-4 py-4" aria-label="Table">
					<ul className="m-0 px-4 list-none flex flex-wrap justify-center gap-2" aria-label="Other players">
						{players.filter(player => player.pID !== me).map(player => (
							<li key={player.pID} className={`max-w-full flex items-baseline gap-2 rounded-lg border bg-table-raised ${players.length > 5 ? 'px-2 py-1 text-sm' : 'px-3 py-2'} ${!result && state.turn === player.pID ? 'border-riso-yellow' : 'border-table-line'}`}>
								<span className="min-w-0 font-bold break-words">{player.name}</span>
								<span className="shrink-0 text-sm text-muted">
									{player.inRound ? `${player.cardCount} ${player.cardCount === 1 ? 'card' : 'cards'}` : 'next round'}
								</span>
							</li>
						))}
					</ul>

					{result ? (
						<div className="w-full max-w-md px-4 text-center">
							<h1 className="m-0 mb-5 font-display-tight text-[clamp(2rem,9vw,2.75rem)] leading-none break-words animate-register">{resultLine(state)}</h1>
							{gameOver ? (
								<>
									<div className="flex flex-wrap justify-center gap-3">
										{state.isHost && <Button text="Play again" onClick={() => { setRefusal(null); restartGame(partyCode, setRefusal); }} />}
										{/* A full page load, not a route change: it closes this socket, so hosting passes on. */}
										<button type="button" onClick={() => window.location.assign('/')} className={ghostButton}>Back to home</button>
									</div>
									{!state.isHost && state.hostName && <p role="status" className="m-0 mt-4">Waiting for {state.hostName} to start another game.</p>}
								</>
							) : (
								<Button className="mx-auto" text="Next round" onClick={() => { setRefusal(null); eightsNextRound(partyCode, state.moveNum); }} />
							)}
							<ol className="m-0 mt-6 p-0 list-none text-left" aria-label={`Scores, first to ${state.winningScore}`}>
								{[...players].sort((a, b) => b.score - a.score).map(player => (
									<li key={player.pID} className="flex justify-between gap-4 py-2 border-b border-table-line">
										<span className="min-w-0 break-words">{player.name}</span>
										<span className="font-mono font-bold">{player.score}</span>
									</li>
								))}
							</ol>
							<p className="m-0 mt-2 text-sm text-muted">First to {state.winningScore} wins.</p>
						</div>
					) : (
						<div className="flex flex-col items-center gap-4">
							<div className="flex items-start gap-4">
								{/* The pile draws too, since that's what people tap; the button below says so in words. */}
								<button
									type="button"
									disabled={!legal.draw}
									onClick={() => move({ type: 'draw' })}
									aria-label={`Draw pile, ${state.drawPileCount} left`}
									className="flex flex-col items-center justify-center w-[104px] h-[146px] p-0 rounded-lg border-2 border-table-line bg-table-raised text-paper shadow-card cursor-pointer enabled:hover:border-muted disabled:cursor-default"
								>
									<span className="font-mono font-bold text-[28px]">{state.drawPileCount}</span>
									<span className="text-sm text-muted">to draw</span>
								</button>
								<span role="img" aria-label={cardName(state.topCard)}><PlayingCard card={state.topCard} size="table" /></span>
							</div>
							<p className="m-0 flex items-center gap-2 text-lg font-bold">
								<SuitIcon suit={state.suit} className="w-6 h-6" />
								<span>{toMatch(state)}</span>
							</p>
						</div>
					)}
				</section>

				{result && notices}
				{!result && (
					<section className="[@media(min-height:600px)]:sticky bottom-0 border-t-2 border-table-line bg-table-raised pb-4" aria-label="Your hand">
						{notices}
						<p role="status" className="m-0 px-4 pt-4 text-center font-bold break-words">{statusLine(state)}</p>
						<div className="overflow-x-auto snap-x">
							<ul ref={handRef} className="m-0 mx-auto px-4 pt-6 pb-4 list-none flex gap-2 w-max">
								{hand.map(card => {
									const blocked = myTurn && !legal.cards.includes(card);
									return (
										<li key={card} className="snap-center">
											<button
												type="button"
												aria-pressed={card === chosen}
												aria-disabled={!legal.cards.includes(card)}
												aria-label={blocked ? `${cardName(card)}, can't be played` : cardName(card)}
												onClick={() => tapCard(card)}
												className={`block p-0 border-0 bg-transparent rounded-lg transition-transform duration-[180ms] ease-out-expo ${card === chosen
													? '-translate-y-3.5 outline outline-[3px] outline-offset-[3px] outline-pink' : ''} ${blocked
													? 'opacity-45 cursor-not-allowed' : myTurn ? 'cursor-pointer' : 'cursor-default'}`}
											>
												<PlayingCard card={card} />
											</button>
										</li>
									);
								})}
							</ul>
						</div>
						<div className="px-4 max-w-md mx-auto">
							{needsSuit ? (
								<div role="group" aria-labelledby="suit-choice">
									<p id="suit-choice" className="m-0 mb-2 text-center font-bold">Play the 8 and change the suit to</p>
									<div className="grid grid-cols-2 gap-2">
										{SUITS.map(suit => (
											<button key={suit} type="button" onClick={() => move({ type: 'play', card: chosen, suit })} className={paperButton}>
												<SuitIcon suit={suit} className="w-6 h-6" />
												<span className="capitalize">{SUIT_NAMES[suit]}</span>
											</button>
										))}
									</div>
								</div>
							) : (
								<div className="flex gap-3">
									{legal.pass
										? <button type="button" onClick={() => move({ type: 'pass' })} className={`${ghostButton} flex-1`}>Pass</button>
										: <button type="button" disabled={!legal.draw} onClick={() => move({ type: 'draw' })} className={`${ghostButton} flex-1`}>Draw a card</button>}
									<Button className="flex-1 !min-w-0 !px-3" disabled={!chosen} text="Play this card" onClick={() => { if (chosen) move({ type: 'play', card: chosen }); }} />
								</div>
							)}
						</div>
					</section>
				)}
				<p className="m-0 py-3 text-center text-sm font-bold bg-table-raised">
					Party code <span className="font-mono tracking-[0.14em]">{partyCode}</span>
				</p>
			</div>
		</Table>
	);
};

export default EightsScreen;
