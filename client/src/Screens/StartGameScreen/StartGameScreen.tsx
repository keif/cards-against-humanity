import React, { useCallback, useEffect, useRef, useState } from 'react';

import Button from '@/components/Button/Button';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import CardRulesEditor from '@/components/CardRulesEditor/CardRulesEditor';
import Card, { LINK } from '@/components/Card/Card';
import PlayerList from '@/components/PlayerList/PlayerList';
import { PlayArea, Table, Tray, TrayHeading, TrayNote } from '@/components/Table/Table';
import FooterSection from '../HomeScreen/FooterSection';
import GameConfigModal from '@/components/GameConfigModal/GameConfigModal';

import { getLobbyState, joinParty, leaveParty, newLobbyState, startGame, onGameStarted, offGameStarted, onHouseRulesIgnored, onResync, onServerError, removePlayer, requestLobbyState } from '@/api';
import { trackEvent } from '@/utils/analytics';
import { describeRules, rulesChanged } from '@/utils/cardRules';
import { Link, useLocation, useParams, useNavigate } from 'react-router-dom';
import { LobbyStateResponse, GameConfig, GameType, GAMES, CardRules, DEFAULT_CARD_RULES, DEFAULT_GAME_CONFIG, PartyDeck } from '@/types';

interface GameState {
	currentPlayerName: string;
	joined: boolean;
	players: string[];
	playerIDs: number[]; // same order as players
	currentPlayerID?: number;
	notice?: string;
	deck?: PartyDeck; // the player-made deck the party is playing
	game?: GameType;
	cardRules?: CardRules;
}

const StartGameScreen = () => {
	const { partyCode } = useParams();
	const navigate = useNavigate();
	// Picked on the deck's page. It stays in the history entry, so it survives a reload, and apart
	// from gameConfig, so resetting the house rules can't drop it.
	const { pathname, state: routeState } = useLocation();
	const chosenDeck: PartyDeck | undefined = routeState?.deck;
	const sharedRules: CardRules | undefined = routeState?.cardRules; // from a game link, checked by readGameLink
	const [state, setState] = useState<GameState>({
		currentPlayerName: '',
		joined: false,
		players: [],
		playerIDs: [],
	});
	const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
	const [gameConfig, setGameConfig] = useState<GameConfig>(DEFAULT_GAME_CONFIG);
	// Saved rules go with the join even if someone else got in first, so the server can say they weren't used.
	const [rulesSaved, setRulesSaved] = useState(false);
	const [rulesIgnored, setRulesIgnored] = useState(false);
	const [chosenGame, setChosenGame] = useState<GameType>(sharedRules ? 'crazyEights' : 'prompts'); // the first player's pick
	const [chosenRules, setChosenRules] = useState(sharedRules ?? DEFAULT_CARD_RULES); // for Crazy Eights
	const [isHost, setIsHost] = useState(false);
	const [hostName, setHostName] = useState<string | null>(null);
	// Unknown until the first lobby reply; false for a code no party has (a typo, or an expired link).
	const [partyFound, setPartyFound] = useState<boolean | null>(null);
	const [removed, setRemoved] = useState(false); // the host removed this player
	const [removingID, setRemovingID] = useState<number | null>(null); // who the host is being asked to confirm
	const closeRemoveDialog = useCallback(() => setRemovingID(null), []);
	// Why the server refused the last join or start, until the player tries again.
	const [serverError, setServerError] = useState<string | null>(null);

	useEffect(() => {
		// Removed on unmount: a lobby left open in the socket would otherwise react to another
		// party's replies, and could navigate back to this party.
		const toGame = (code: string, game?: GameType) => navigate(`${GAMES[game ?? 'prompts'].path}/${code}`);
		let stopLobby: (() => void) | undefined;
		let stopLobbyUpdates: (() => void) | undefined;
		if (partyCode) {
			stopLobby = getLobbyState(partyCode, (response: LobbyStateResponse) => {

				// This fires on every lobby broadcast (e.g. another player joining), so read the
				// latest state and keep a name the player is still typing until they've joined.
				setState((prev) => ({
					...prev,
					currentPlayerName: response?.currentPlayer?.name || prev.currentPlayerName,
					joined: !!response?.currentPlayer,
					players: response?.players || [],
					playerIDs: response?.playerIDs || [],
					currentPlayerID: response?.currentPlayer?.pID,
					notice: response?.notice,
					deck: response?.deck,
					game: response?.game,
					cardRules: response?.cardRules
				}));
				setRemoved(response?.removed === true);
				// The server picks the host (earliest seat still here) and only accepts Start from them.
				setPartyFound(response?.exists !== false);
				setIsHost(response?.isHost === true);
				setHostName(response?.hostName ?? null);
				// The game started while this player was offline, so they missed gameStarted.
				if (response?.started && response?.currentPlayer) {
					toGame(partyCode, response.game);
				}
			});
			stopLobbyUpdates = newLobbyState(partyCode);

			// Listen for game start event
			onGameStarted((data) => {
				// Only the host's client counts the start, once the server confirms it.
				if (startPending.current) {
					startPending.current = false;
					trackEvent('game_started', { game: gameRef.current, players: playerCountRef.current, deck: deckModeRef.current, ...(changedRef.current && { rules: sharedRules ? 'shared' : 'changed' }) });
				}
				toGame(data.partyCode, gameRef.current);
			});
		}

		// After a reconnect or wake, fetch the lobby again (this also puts the socket back in the room).
		const stopResync = partyCode ? onResync(() => requestLobbyState(partyCode)) : undefined;
		const stopServerErrors = onServerError(setServerError);
		const stopRulesIgnored = onHouseRulesIgnored(() => setRulesIgnored(true));

		// Cleanup listener on unmount
		return () => {
			offGameStarted();
			stopResync?.();
			stopServerErrors();
			stopRulesIgnored();
			stopLobby?.();
			stopLobbyUpdates?.();
			if (partyCode) leaveParty(partyCode);
		};
	}, []);

	// Once someone has joined, the party's game is the server's to say. A deck is for the original.
	const game: GameType = state.players.length > 0 ? state.game ?? 'prompts' : chosenDeck ? 'prompts' : chosenGame;
	const { minPlayers } = GAMES[game];
	const cardRules = game !== 'crazyEights' ? undefined : state.players.length > 0 ? state.cardRules : chosenRules;

	// Looked up on every render, so the dialog closes if they leave or hosting passes on.
	const removingName = isHost && removingID !== null ? state.players[state.playerIDs.indexOf(removingID)] : undefined;
	// Then forget it, so the dialog can't come back if hosting does.
	useEffect(() => {
		if (removingID !== null && removingName === undefined) setRemovingID(null);
	}, [removingID, removingName]);

	// Set on submit, cleared once the server confirms the join, so rejected or retried
	// attempts and rejoins after a reload don't count as joins.
	const joinPending = useRef(false);
	// Same for the host's Start click; the player count is read when the server confirms.
	const startPending = useRef(false);
	const playerCountRef = useRef(0);
	playerCountRef.current = state.players.length;
	const gameRef = useRef(game);
	gameRef.current = game;
	const changedRef = useRef(false);
	changedRef.current = cardRules !== undefined && rulesChanged(cardRules);
	const deckModeRef = useRef('none');
	deckModeRef.current = !state.deck ? 'none' : state.deck.only ? 'only' : 'mixed';
	useEffect(() => {
		if (state.joined && joinPending.current) {
			joinPending.current = false;
			trackEvent('party_joined');
		}
	}, [state.joined]);

	const handleFormSubmit = (event: React.FormEvent<HTMLFormElement | HTMLButtonElement>) => {
		event.preventDefault();
		if (!state.joined && partyCode) {
			const name = state.currentPlayerName;
			// Store party info in localStorage for session persistence
			localStorage.setItem('cah_player_name', name);
			localStorage.setItem('cah_party_code', partyCode);
			setServerError(null);
			setRulesIgnored(false);
			joinParty({
				name,
				partyCode,
				gameConfig: chosenDeck
					? { ...gameConfig, deckID: chosenDeck.id, deckOnly: chosenDeck.only }
					: chosenGame !== 'prompts' ? { ...DEFAULT_GAME_CONFIG, game: chosenGame, ...(chosenGame === 'crazyEights' && { cardRules: chosenRules }) }
						: rulesSaved ? gameConfig : undefined
			});
			joinPending.current = true;
		}
	}

	// TODO: REFACTOR: need to pass this to the PlayerList Component
	// to retrieve the user input (nested)
	const updatePlayerName = (playerName: string) => {
		setState((prev) => ({
			...prev,
			currentPlayerName: playerName
		}));
	};

	const handleStartGame = () => {
		if (partyCode) {
			setServerError(null);
			startPending.current = true;
			startGame(partyCode);
		}
	};

	const handleSaveConfig = (config: GameConfig) => {
		console.log('⚙️ Config Saved:', config);
		setGameConfig(config);
		setRulesSaved(true);
	};

	const renderButton = () => {
		const isFirstPlayer = state.players.length === 0;
		const hasConfiguredRules = gameConfig.enabledRules.rebootingTheUniverse ||
			gameConfig.enabledRules.packingHeat ||
			gameConfig.enabledRules.happyEnding ||
			gameConfig.enabledRules.neverHaveIEver ||
			gameConfig.enabledRules.godIsDead ||
			gameConfig.enabledRules.survivalOfTheFittest ||
			gameConfig.enabledRules.seriousBusiness ||
			(gameConfig.packs?.length ?? 1) > 1;

		return (
			<div className="flex flex-col gap-3 w-full">
				{isFirstPlayer && !chosenDeck && (
					<fieldset className="m-0 p-0 border-0 flex flex-col gap-2 text-left">
						<legend className="p-0 mb-2 font-bold text-paper">Pick a game</legend>
						{(Object.keys(GAMES) as GameType[]).map(type => (
							<label key={type} className="flex items-start gap-3 min-h-[48px] p-3 border-2 border-table-line rounded-lg text-paper cursor-pointer hover:border-muted has-[:checked]:border-paper">
								<input type="radio" name="game" value={type} checked={chosenGame === type} onChange={() => setChosenGame(type)} className="shrink-0 w-5 h-5 m-0 accent-paper" />
								<span>
									<strong className="block">{GAMES[type].name}</strong>
									<span className="text-sm text-muted">{GAMES[type].description}</span>
								</span>
							</label>
						))}
					</fieldset>
				)}
				{isFirstPlayer && game === 'prompts' && (
					<>
						<button
							type="button"
							onClick={() => setIsConfigModalOpen(true)}
							className="min-h-[48px] px-6 border-2 border-table-line rounded-lg text-paper hover:border-muted font-bold text-center flex items-center justify-center gap-2"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
								strokeLinejoin="round"
								className="w-5 h-5"
							>
								<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
								<circle cx="12" cy="12" r="3" />
							</svg>
							{hasConfiguredRules ? 'House rules set' : 'Set house rules (optional)'}
						</button>
						<p className="text-sm text-muted -mt-1">
							House rules lock once you join.
						</p>
					</>
				)}
				{isFirstPlayer && cardRules && (
					<>
						<CardRulesEditor rules={cardRules} onChange={setChosenRules} />
						<p aria-live="polite" className="m-0 text-left text-sm text-muted">{describeRules(cardRules).join(' ')} Rules lock once you join.</p>
					</>
				)}
				<Button
					className="center"
					disabled={state.currentPlayerName?.length === 0}
					onClick={(event: React.FormEvent<HTMLFormElement | HTMLButtonElement>) => handleFormSubmit(event)}
					type="submit"
					text={'Join party'}
				/>
			</div>
		);
	}

	const renderStartButton = () => (
		<div className="flex flex-col gap-3 w-full">
			{isHost ? (
				<Button
					className="center"
					disabled={state.players?.length < minPlayers}
					onClick={handleStartGame}
					text={'Start the game'}
				/>
			) : (
				<p className="m-0 text-center font-bold text-paper" role="status">
					{hostName ? `Waiting for ${hostName} to start the game.` : 'Waiting for the host to start the game.'}
				</p>
			)}
		</div>
	)

	// Once someone has joined, the party's deck is the server's to say.
	const deck = state.players.length > 0 ? state.deck : chosenDeck;

	// They picked the same game, but with rules of their own.
	const ownRulesUnused = chosenGame === 'crazyEights' && game === chosenGame && !chosenDeck && (rulesChanged(chosenRules) || !!chosenRules.name);

	if (removed) {
		return (
			<div className="flex flex-col flex-1">
				<div className="flex-1">
					<Table>
						<div className="max-w-[28rem] mx-auto px-4 py-16 text-center">
							<p role="alert" className="m-0 mb-6 inline-flex items-start gap-2 text-left">
								<span className="font-mono font-bold text-xs bg-error text-ink px-1.5 py-0.5 rounded-sm">REMOVED</span>
								<span>The host removed you from this party, so you can't rejoin it.</span>
							</p>
							<div className="flex flex-col gap-3">
								<Link to="/" className="inline-flex items-center justify-center min-h-[52px] px-6 bg-pink text-ink rounded-lg shadow-press font-bold no-underline hover:bg-pink-hover">
									Start a new party
								</Link>
							</div>
						</div>
					</Table>
				</div>
				<FooterSection />
			</div>
		);
	}

	if (partyFound === false) {
		return (
			<div className="flex flex-col flex-1">
				<div className="flex-1">
					<Table>
					<div className="max-w-[28rem] mx-auto px-4 py-16 text-center">
						<p role="alert" className="m-0 mb-6 inline-flex items-start gap-2 text-left">
							<span className="font-mono font-bold text-xs bg-error text-ink px-1.5 py-0.5 rounded-sm">NOPE</span>
							<span>No party with the code <span className="font-mono font-bold">{partyCode}</span>. Check it with whoever sent it.</span>
						</p>
						<div className="flex flex-col gap-3">
							<Link to="/join" className="inline-flex items-center justify-center min-h-[52px] px-6 bg-pink text-ink rounded-lg shadow-press font-bold no-underline hover:bg-pink-hover">
								Try another code
							</Link>
							<Link to="/" className="text-paper font-bold">Start a new party</Link>
						</div>
					</div>
					</Table>
				</div>
				<FooterSection />
			</div>
		);
	}

	return (
		<div className="flex flex-col flex-1">
			<div className="flex-1">
				<Table>
					<PlayArea>
						<p className="m-0 px-4 pt-4 text-center text-sm font-bold text-muted">
							Send the code or this page's link to your friends. You need at least {minPlayers} people to play.
						</p>
						<Card cardType={LINK} link={partyCode} />
						{/* A new tab, since leaving the lobby gives up the player's place in it. */}
						{game === 'prompts' && <p className="m-0 px-4 pb-4 text-center text-sm text-muted">
							Got a TV? Open{' '}
							<a href={`/tv/${partyCode}`} target="_blank" rel="noopener noreferrer" className="text-paper font-bold underline underline-offset-4">
								{window.location.host}/tv/{partyCode}
							</a>{' '}
							on the laptop or tablet connected to it.
						</p>}
					</PlayArea>
					<Tray>
						<TrayHeading>Players Joined</TrayHeading>
						<form className="mx-auto text-center max-w-[20rem]" onSubmit={handleFormSubmit}>
							<PlayerList players={state.players} joined={state.joined} className="center"
								playerIDs={state.playerIDs} currentPlayerID={state.currentPlayerID}
								onRemove={state.joined && isHost ? setRemovingID : undefined}
								onChange={updatePlayerName} />
							{game !== 'prompts' && state.players.length > 0 && (
								<div className="my-3 text-left text-paper">
									<p className="m-0 break-words">Playing <strong>{cardRules?.name ?? GAMES[game].name}</strong>{cardRules?.name && `, a kind of ${GAMES[game].name}`}</p>
									{cardRules && <p className="m-0 mt-1 text-sm text-muted">{describeRules(cardRules).join(' ')}</p>}
								</div>
							)}
							{deck && (
								<div className="my-3 text-left text-paper">
									<p className="m-0 break-words">
										Playing <strong>{deck.title}</strong>{deck.only ? ', and nothing else.' : ', mixed with the base game.'}{' '}
										{/* A new tab, since leaving the lobby gives up the player's place in it. */}
										<a href={`/decks/${deck.id}`} target="_blank" rel="noopener noreferrer" className="text-paper font-bold underline underline-offset-4">See the cards</a>
									</p>
									{state.players.length === 0 && (
										<button
											type="button"
											onClick={() => navigate(pathname, { replace: true, state: null })}
											className="min-h-[48px] p-0 border-0 bg-transparent text-muted font-bold underline underline-offset-4 cursor-pointer hover:text-paper"
										>
											Play without this deck
										</button>
									)}
								</div>
							)}
							{state.notice && (
								<p role="status" className="m-0 mb-3 flex items-start gap-2 text-left text-paper">
									<span className="shrink-0 font-mono font-bold text-xs bg-riso-yellow text-ink px-1.5 py-0.5 rounded-sm">HEADS UP</span>
									<span className="min-w-0 break-words">{state.notice}</span>
								</p>
							)}
							{rulesIgnored && (chosenGame === 'prompts' || chosenGame !== game || ownRulesUnused) && (
								<p role="status" className="m-0 mb-3 flex items-start gap-2 text-left text-paper">
									<span className="shrink-0 font-mono font-bold text-xs bg-riso-yellow text-ink px-1.5 py-0.5 rounded-sm">HEADS UP</span>
									<span className="min-w-0 break-words">Someone else joined first, so their {ownRulesUnused ? 'rules apply' : chosenDeck ? 'deck and house rules apply' : chosenGame !== 'prompts' ? 'game applies' : 'house rules apply'}. {chosenGame !== 'prompts' && !chosenDeck && !ownRulesUnused ? 'Yours wasn\'t used.' : 'Yours weren\'t used.'}</span>
								</p>
							)}
							{serverError && (
								<p role="alert" className="m-0 mb-3 flex items-start gap-2 text-left text-paper">
									<span className="font-mono font-bold text-xs bg-error text-ink px-1.5 py-0.5 rounded-sm">NOPE</span>
									<span>{serverError}</span>
								</p>
							)}
							{state.joined ? renderStartButton() : renderButton()}
						</form>
						<TrayNote>
							{state.players.length < minPlayers ? `Need at least ${minPlayers} players to start game` : 'Ready to start Game!'}
						</TrayNote>
					</Tray>
				</Table>
			</div>
			<FooterSection />
			{removingID !== null && removingName !== undefined && partyCode && (
				<ConfirmDialog
					title={`Remove ${removingName}?`}
					message="They can't rejoin this party."
					confirmLabel="Remove them"
					onConfirm={() => {
						setServerError(null);
						removePlayer(partyCode, removingID, setServerError);
						closeRemoveDialog();
					}}
					onCancel={closeRemoveDialog}
				/>
			)}
			<GameConfigModal
				isOpen={isConfigModalOpen}
				onClose={() => setIsConfigModalOpen(false)}
				onSave={handleSaveConfig}
				initialConfig={gameConfig}
				deckOnly={chosenDeck?.only}
			/>
		</div>
	);
};

export default StartGameScreen;
