import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fishAsk, watchFish } from '@/api';
import { ROUTE_PARAM } from '@/App';
import Button from '@/components/Button/Button';
import PlayingCard, { cardName, rankName } from '@/components/PlayingCard/PlayingCard';
import { Table } from '@/components/Table/Table';
import { Notices, PlayAgain, TurnGameTable } from '@/components/TurnGame/TurnGame';
import { FishEvent, FishState, GAMES, PlayingCardID, Rank } from '@/types';
import { useTurnGame } from '@/utils/useTurnGame';

const { minPlayers } = GAMES.goFish;
const RANKS = '23456789TJQKA';
const rankOf = (card: PlayingCardID): Rank => card[1];
const byRank = (a: PlayingCardID, b: PlayingCardID) => RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)) || a.localeCompare(b);

const plural = (rank: Rank) => `${rankName(`-${rank}`)}s`;
const bookList = (books: Rank[]) => books.map(plural).join(', ');
const names = new Intl.ListFormat('en-US', { style: 'long' });

const nameOf = (state: FishState, pID: number, you = 'you') => pID === state.me ? you : state.players.find(player => player.pID === pID)?.name ?? 'Someone';

// Whose move it is, in words.
const statusLine = (state: FishState, rank?: Rank, target?: number): string => {
	if (state.turn === state.me) {
		if (!rank) return 'Your turn. Pick a card to ask for.';
		return target === undefined ? 'Now pick who to ask.' : 'Your turn. Ask when you\'re ready.';
	}
	const waiting = `Waiting for ${nameOf(state, state.turn)} to ask.`;
	if (!state.players.find(player => player.pID === state.me)?.inRound) return `You're in from the next game. ${waiting}`;
	if (state.hand.length > 0) return waiting;
	return `${state.pondCount > 0 ? 'You\'ll draw a card on your turn.' : 'You\'re out of cards.'} ${waiting}`;
};

const askLine = (state: FishState, { asker, target, rank, got, lucky, book }: FishEvent): string => {
	const asked = `${nameOf(state, asker, 'You')} asked ${nameOf(state, target)} for ${plural(rank)}`;
	return `${asked}${got ? ` and got ${got}` : lucky ? ', went fishing and drew one' : ''}.${book ? ` New book: ${plural(book)}.` : ''}`;
};

const headline = (state: FishState, { asker, got, lucky }: FishEvent): string => {
	if (got) return `${got} for ${nameOf(state, asker)}!`;
	return lucky ? 'Lucky catch!' : 'Go fish!';
};

const winnerLine = (state: FishState, winners: number[]): string => {
	const who = names.format(winners.map((pID, i) => nameOf(state, pID, i === 0 ? 'You' : 'you')));
	if (winners.length > 1) return `${who} tie!`;
	return winners[0] === state.me ? 'You win!' : `${who} wins!`;
};

const FishScreen = () => {
	const { partyCode = '' } = useParams<ROUTE_PARAM>();
	const { state, refusal, setRefusal } = useTurnGame(partyCode, watchFish);
	// Only good for the state it was made on, so that a second tap on the button can't ask for
	// cards that were just handed over.
	const [choice, setChoice] = useState<{ moveNum: number; rank?: Rank; target?: number } | null>(null);

	// On a phone the hand runs off the side: show the card just drawn.
	const handRef = useRef<HTMLUListElement>(null);
	useEffect(() => {
		handRef.current?.querySelector('[data-drew=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
	}, [state?.moveNum]);

	if (!state) return <Table><p role="status" className="m-0 py-16 text-center text-muted">Getting your cards…</p></Table>;

	const { drew, log, me, players, pondCount, winners } = state;
	const myTurn = !winners && state.turn === me;
	const others = players.filter(player => player.pID !== me);
	const myBooks = players.find(player => player.pID === me)?.books ?? [];
	const crowded = others.length > 2;
	const askable = others.filter(player => player.cardCount > 0);

	const chosen = myTurn && choice?.moveNum === state.moveNum ? choice : undefined;
	const rank = chosen?.rank;
	const target = myTurn && askable.length === 1 ? askable[0].pID : chosen?.target;
	const choose = (next: { rank?: Rank; target?: number }) => setChoice({ ...chosen, moveNum: state.moveNum, ...next });

	const latest = log[log.length - 1];
	const earlier = log.slice(0, -1).reverse();

	return (
		<TurnGameTable
			partyCode={partyCode}
			title={GAMES.goFish.name}
			state={state}
			scores={players.map(({ pID, name, books }) => ({ pID, name, score: books.length }))}
			gameOver={!!winners}
			removeMessage={players.length <= minPlayers
				? `That leaves fewer than ${minPlayers} players, so everyone goes back to the lobby.`
				: 'Their cards go back in the pond, and the game goes on without them.'}
			setRefusal={setRefusal}
		>
			{winners ? (
				<section className="flex-1 flex flex-col items-center justify-center py-4" aria-label="Result">
					<div className="w-full max-w-md px-4 text-center">
						<h1 className="m-0 mb-5 font-display-tight text-[clamp(2rem,9vw,2.75rem)] leading-none break-words animate-register">{winnerLine(state, winners)}</h1>
						<PlayAgain partyCode={partyCode} state={state} setRefusal={setRefusal} />
						<Notices notice={state.notice} refusal={refusal} />
						<ol className="m-0 mt-6 p-0 list-none text-left" aria-label="Books">
							{[...players].sort((a, b) => b.books.length - a.books.length).map(player => (
								<li key={player.pID} className="flex justify-between gap-4 py-2 border-b border-table-line">
									<span className="min-w-0 break-words">
										<span className="block font-bold">{player.name}</span>
										<span className="text-sm text-muted">{bookList(player.books)}</span>
									</span>
									<span className="font-mono font-bold">{player.books.length}</span>
								</li>
							))}
						</ol>
						<p className="m-0 mt-2 text-sm text-muted">Most books wins.</p>
					</div>
				</section>
			) : (
				<>
					<section className="flex-1 flex flex-col items-center justify-evenly gap-4 py-4" aria-label="Table">
						{/* Two columns on a phone, or a big table pushes the latest ask under the hand. */}
						<ul className={`m-0 px-4 list-none justify-center gap-2 ${crowded ? 'w-full sm:w-auto grid grid-cols-2 sm:flex sm:flex-wrap' : 'flex flex-wrap'}`} aria-label="Other players">
							{others.map(player => {
								const details = (
									<>
										<span className={crowded ? 'block sm:flex sm:items-baseline sm:gap-2' : 'flex items-baseline gap-2'}>
											<span className="min-w-0 font-bold break-words">{player.name}</span>{' '}
											<span className="shrink-0 whitespace-nowrap text-sm text-muted">
												{player.inRound ? `${player.cardCount} ${player.cardCount === 1 ? 'card' : 'cards'}` : 'next game'}
											</span>
										</span>
										{player.books.length > 0 && <span className="block text-sm">Books: {bookList(player.books)}</span>}
									</>
								);
								const box = `block w-full min-h-[48px] rounded-lg border-2 bg-table-raised text-paper text-left ${crowded ? 'h-full px-2 py-1 text-sm sm:px-3 sm:py-2 sm:text-base' : 'px-3 py-2'}`;
								return (
									<li key={player.pID} className="min-w-0 max-w-full">
										{myTurn ? (
											<button
												type="button"
												disabled={player.cardCount === 0}
												aria-pressed={player.pID === target}
												onClick={() => choose({ target: player.pID })}
												className={`${box} cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${player.pID === target ? 'border-pink' : 'border-table-line enabled:hover:border-muted'}`}
											>
												{details}
											</button>
										) : <div className={`${box} ${state.turn === player.pID ? 'border-riso-yellow' : 'border-table-line'}`}>{details}</div>}
									</li>
								);
							})}
						</ul>

						<div className="w-full max-w-md px-4 text-center">
							{latest && (
								<div role="status">
									{/* The key replays the entrance for each new ask. */}
									<p key={`${latest.turn}-${log.filter(({ turn }) => turn === latest.turn).length}`} className="m-0 mb-2 font-display-tight text-[clamp(2rem,9vw,2.75rem)] leading-none break-words animate-register">{headline(state, latest)}</p>
									<p className="m-0 break-words">{askLine(state, latest)}</p>
								</div>
							)}
							{earlier.length > 0 && (
								<ul className="m-0 mt-3 p-0 list-none text-sm text-muted" aria-label="Earlier asks">
									{earlier.map((event, i) => (
										<li key={earlier.length - i} className="py-0.5 break-words">{askLine(state, event)}{!event.got && !event.lucky && ' Go fish!'}</li>
									))}
								</ul>
							)}
							<p className="m-0 mt-3 text-sm font-bold">{pondCount === 0 ? 'The pond is empty' : `${pondCount} ${pondCount === 1 ? 'card' : 'cards'} in the pond`}</p>
						</div>
					</section>

					<section className="[@media(min-height:600px)]:sticky bottom-0 border-t-2 border-table-line bg-table-raised pb-4" aria-label="Your hand">
						<Notices notice={state.notice} refusal={refusal} />
						<p role="status" className="m-0 px-4 pt-4 text-center font-bold break-words">{statusLine(state, rank, target)}</p>
						{drew && <p role="status" className="m-0 px-4 pt-1 text-center text-sm">You drew the {cardName(drew)}.</p>}
						<div className="overflow-x-auto snap-x">
							<ul ref={handRef} className="m-0 mx-auto px-4 pt-6 pb-4 list-none flex gap-2 w-max" aria-label="Your cards">
								{[...state.hand].sort(byRank).map(card => {
									const picked = rankOf(card) === rank;
									return (
										<li key={card} data-drew={card === drew} className="snap-center">
											<button
												type="button"
												aria-pressed={picked}
												aria-disabled={!myTurn}
												aria-label={cardName(card)}
												onClick={() => { if (myTurn) choose({ rank: picked ? undefined : rankOf(card) }); }}
												className={`block p-0 border-0 bg-transparent rounded-lg transition-transform duration-[180ms] ease-out-expo ${picked
													? '-translate-y-3.5 outline outline-[3px] outline-offset-[3px] outline-pink' : ''} ${myTurn ? 'cursor-pointer' : 'cursor-default'}`}
											>
												<PlayingCard card={card} />
											</button>
										</li>
									);
								})}
							</ul>
						</div>
						<div className="px-4 max-w-md mx-auto">
							{myTurn && <Button
								className="w-full !h-auto min-h-[52px] !min-w-0 !px-3 py-2 [overflow-wrap:anywhere]"
								disabled={!rank || target === undefined}
								text={!rank ? 'Ask for cards' : `Ask ${target === undefined ? '' : `${nameOf(state, target)} `}for ${plural(rank)}`}
								onClick={() => {
									if (!rank || target === undefined) return;
									setRefusal(null);
									fishAsk(partyCode, state.moveNum, { target, rank });
								}}
							/>}
							{myBooks.length > 0 && <p className="m-0 mt-3 text-center text-sm">Your books: {bookList(myBooks)}</p>}
						</div>
					</section>
				</>
			)}
		</TurnGameTable>
	);
};

export default FishScreen;
