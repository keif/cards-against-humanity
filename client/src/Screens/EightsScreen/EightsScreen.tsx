import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { eightsMove, eightsNextRound, watchEights } from '@/api';
import { ROUTE_PARAM } from '@/App';
import Button from '@/components/Button/Button';
import { LinkField } from '@/components/DeckPage/DeckPage';
import PlayingCard, { cardName, rankName, SUIT_NAMES, SuitIcon } from '@/components/PlayingCard/PlayingCard';
import { Table } from '@/components/Table/Table';
import { ghostButton, Notices, paperButton, PlayAgain, TurnGameTable } from '@/components/TurnGame/TurnGame';
import { EightsMove, EightsState, GAMES, PlayingCardID, Suit } from '@/types';
import { describeLastPlay, describeRules, gameLink, goalText, POWER_EFFECTS } from '@/utils/cardRules';
import { useTurnGame } from '@/utils/useTurnGame';

const SUITS = Object.keys(SUIT_NAMES) as Suit[];
const { minPlayers } = GAMES.crazyEights;
const isWild = (card: PlayingCardID, { rules }: EightsState) => rules.powers[card[1]] === 'wild';

const nameOf = (state: EightsState, pID: number | null) => state.players.find(player => player.pID === pID)?.name;

const toMatch = (state: EightsState): string => {
	const { topCard, suit } = state;
	if (isWild(topCard, state)) return `Match ${SUIT_NAMES[suit]}`;
	const rank = rankName(topCard);
	return `Match ${SUIT_NAMES[suit]} or ${rank === 'ace' || rank === '8' ? 'an' : 'a'} ${rank}`;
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

// In the order they play after this player, then anyone waiting to be dealt in. A reverse turns it round.
const othersInOrder = ({ players, me }: EightsState) => {
	const mine = players.findIndex(player => player.pID === me);
	const others = [...players.slice(mine + 1), ...players.slice(0, mine)];
	return [...others.filter(player => player.inRound), ...others.filter(player => !player.inRound)];
};

const EightsScreen = () => {
	const { partyCode = '' } = useParams<ROUTE_PARAM>();
	const { state, refusal, setRefusal } = useTurnGame(partyCode, watchEights);
	const [selected, setSelected] = useState<PlayingCardID | null>(null);

	// Or a card dealt again later would arrive selected, and one tap would play it.
	useEffect(() => {
		setSelected(card => card && state && !state.result && state.turn === state.me && state.hand.includes(card) ? card : null);
	}, [state]);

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
	const gameOver = state.gameWinner !== null;
	const chosen = selected && legal.cards.includes(selected) ? selected : null;
	// Playing the last card ends the round, so nobody follows it and it does nothing else.
	const needsSuit = chosen !== null && isWild(chosen, state) && hand.length > 1;
	const effect = chosen && hand.length > 1 && POWER_EFFECTS[state.rules.powers[chosen[1]]];
	const lastPlay = describeLastPlay(state);
	const goal = goalText(state.winningScore);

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

	// Kept with the hand, which stays on screen when a big table has to scroll.
	const notices = <Notices notice={state.notice} refusal={refusal} />;

	return (
		<TurnGameTable
			partyCode={partyCode}
			title={`Round ${state.roundNum}`}
			state={state}
			scores={players}
			gameOver={gameOver}
			removeMessage={players.length <= minPlayers
				? `That leaves fewer than ${minPlayers} players, so everyone goes back to the lobby. Scores are saved.`
				: 'The game goes on without them.'}
			setRefusal={setRefusal}
		>
			<section className="flex-1 flex flex-col items-center justify-evenly gap-4 py-4" aria-label="Table">
				<ul className="m-0 px-4 list-none flex flex-wrap justify-center gap-2" aria-label="Other players, in playing order">
					{othersInOrder(state).map(player => (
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
							<PlayAgain partyCode={partyCode} state={state} setRefusal={setRefusal} />
						) : (
							<Button className="mx-auto" text="Next round" onClick={() => { setRefusal(null); eightsNextRound(partyCode, state.moveNum); }} />
						)}
						<ol className="m-0 mt-6 p-0 list-none text-left" aria-label={`Scores. ${goal}`}>
							{[...players].sort((a, b) => b.score - a.score).map(player => (
								<li key={player.pID} className="flex justify-between gap-4 py-2 border-b border-table-line">
									<span className="min-w-0 break-words">{player.name}</span>
									<span className="font-mono font-bold">{player.score}</span>
								</li>
							))}
						</ol>
						<p className="m-0 mt-2 text-sm text-muted">{goal}</p>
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
					{lastPlay && <p role="status" className="m-0 px-4 pt-3 text-center text-sm break-words">{lastPlay}</p>}
					<p role="status" className="m-0 px-4 pt-4 text-center font-bold break-words">{statusLine(state)}</p>
					{effect && <p role="status" className="m-0 px-4 pt-1 text-center text-sm">{effect}</p>}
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
								<p id="suit-choice" className="m-0 mb-2 text-center font-bold">Play the {rankName(chosen)} and change the suit to</p>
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
			<details className="px-4 text-sm">
				<summary className="flex items-center justify-center min-h-[48px] font-bold text-muted underline underline-offset-4 cursor-pointer hover:text-paper"><span className="min-w-0 break-words">{state.rules.name ? `Rules of ${state.rules.name}` : 'Rules'}</span></summary>
				<ul className="m-0 mx-auto pl-5 pb-4 w-fit max-w-md space-y-1">{describeRules(state.rules).map(rule => <li key={rule}>{rule}</li>)}</ul>
				<div className="mx-auto max-w-md pb-4">
					<LinkField label="Link to this game" url={gameLink(state.rules)} copyLabel="Copy game link" hint="Opens a new party with this game, not this party." />
				</div>
			</details>
		</TurnGameTable>
	);
};

export default EightsScreen;
