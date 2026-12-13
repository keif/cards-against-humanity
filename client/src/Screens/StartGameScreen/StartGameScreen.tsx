import React, { useCallback, useEffect, useRef, useState } from 'react';

import Bottom from '@/components/Bottom/Bottom';
import Button from '@/components/Button/Button';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import Card, { LINK } from '@/components/Card/Card';
import Footer from '@/components/Footer/Footer';
import PlayerList from '@/components/PlayerList/PlayerList';
import Screen from '@/components/Screen/Screen';
import Title from '@/components/Title/Title';
import Top from '@/components/Top/Top';
import FooterSection from '../HomeScreen/FooterSection';
import GameConfigModal from '@/components/GameConfigModal/GameConfigModal';

import { getLobbyState, joinParty, leaveParty, newLobbyState, startGame, onGameStarted, offGameStarted, onResync, onServerError, removePlayer, requestLobbyState } from '@/api';
import { Link, useLocation, useParams, useNavigate } from 'react-router-dom';
import { LobbyStateResponse, GameConfig, DEFAULT_GAME_CONFIG } from '@/types';
import { countBucket, trackEvent } from '@/utils/analytics';

interface GameState {
	currentPlayerName: string;
	joined: boolean;
	players: string[];
	playerIDs: number[]; // same order as players
	currentPlayerID?: number;
	notice?: string;
}

const StartGameScreen = () => {
	const { partyCode } = useParams();
	const navigate = useNavigate();
	const [state, setState] = useState<GameState>({
		currentPlayerName: '',
		joined: false,
		players: [],
		playerIDs: [],
	});
	const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
	const [gameConfig, setGameConfig] = useState<GameConfig>(DEFAULT_GAME_CONFIG);
	const [isHost, setIsHost] = useState(false);
	const [hostName, setHostName] = useState<string | null>(null);
	// Unknown until the first lobby reply; false for a code no party has (a typo, or an expired link).
	const [partyFound, setPartyFound] = useState<boolean | null>(null);
	const [removed, setRemoved] = useState(false); // the host removed this player
	const [removingID, setRemovingID] = useState<number | null>(null); // who the host is being asked to confirm
	const closeRemoveDialog = useCallback(() => setRemovingID(null), []);
	// Why the server refused the last join or start, until the player tries again.
	const [serverError, setServerError] = useState<string | null>(null);
	// Analytics: the home page and the join screen pass via 'code'; anything else opened an invite link.
	const location = useLocation();
	const joinVia = (location.state as { via?: string } | null)?.via === 'code' ? 'code' : 'link';
	// Set when a non-host asks to join, until the server confirms it (so reconnects don't count).
	const joinPending = useRef(false);
	// Player count when this host pressed Start, until the server confirms the game started.
	const startPendingPlayers = useRef<number | null>(null);

	useEffect(() => {
		// Removed on unmount: a lobby left open in the socket would otherwise react to another
		// party's replies, and could navigate back to this party.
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
					notice: response?.notice
				}));
				setRemoved(response?.removed === true);
				if (joinPending.current && response?.currentPlayer) {
					joinPending.current = false;
					trackEvent('party_joined', { via: joinVia });
				}
				// The server picks the host (earliest seat still here) and only accepts Start from them.
				setPartyFound(response?.exists !== false);
				setIsHost(response?.isHost === true);
				setHostName(response?.hostName ?? null);
				// The game started while this player was offline, so they missed gameStarted.
				if (response?.started && response?.currentPlayer) {
					navigate(`/${partyCode}`);
				}
			});
			stopLobbyUpdates = newLobbyState(partyCode);

			// Listen for game start event
			onGameStarted((data) => {
				// Only the host can start, so only their client has a pending start to record.
				if (startPendingPlayers.current !== null) {
					trackEvent('game_started', { players: countBucket(startPendingPlayers.current) });
					startPendingPlayers.current = null;
				}
				navigate(`/${data.partyCode}`);
			});
		}

		// After a reconnect or wake, fetch the lobby again (this also puts the socket back in the room).
		const stopResync = partyCode ? onResync(() => requestLobbyState(partyCode)) : undefined;
		const stopServerErrors = onServerError(setServerError);

		// Cleanup listener on unmount
		return () => {
			offGameStarted();
			stopResync?.();
			stopServerErrors();
			stopLobby?.();
			stopLobbyUpdates?.();
			if (partyCode) leaveParty(partyCode);
		};
	}, []);

	// Looked up on every render, so the dialog closes if they leave or hosting passes on.
	const removingName = isHost && removingID !== null ? state.players[state.playerIDs.indexOf(removingID)] : undefined;
	// Then forget it, so the dialog can't come back if hosting does.
	useEffect(() => {
		if (removingID !== null && removingName === undefined) setRemovingID(null);
	}, [removingID, removingName]);

	const handleFormSubmit = (event: React.FormEvent<HTMLFormElement | HTMLButtonElement>) => {
		event.preventDefault();
		if (!state.joined && partyCode) {
			const name = state.currentPlayerName;
			// Store party info in localStorage for session persistence
			localStorage.setItem('cah_player_name', name);
			localStorage.setItem('cah_party_code', partyCode);
			// First player in the party (no existing players) becomes host and sets config
			const isFirstPlayer = state.players.length === 0;
			const configToSend = isFirstPlayer ? gameConfig : undefined;
			console.log('🚀 Joining Party:', {
				isFirstPlayer,
				playersCount: state.players.length,
				configToSend,
				rebootingEnabled: configToSend?.enabledRules?.rebootingTheUniverse
			});
			setServerError(null);
			// The first player made the party (party_created), so only later players count as joining.
			joinPending.current = !isFirstPlayer;
			joinParty({ name, partyCode, gameConfig: configToSend });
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
			startPendingPlayers.current = state.players.length;
			startGame(partyCode);
		}
	};

	const handleSaveConfig = (config: GameConfig) => {
		console.log('⚙️ Config Saved:', config);
		setGameConfig(config);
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
				{isFirstPlayer && (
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
			{isHost && (
				<button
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
					House rules
				</button>
			)}
			{isHost ? (
				<Button
					className="center"
					disabled={state.players?.length < 3}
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

	if (removed) {
		return (
			<div className="flex flex-col flex-1">
				<div className="flex-1">
					<Screen>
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
					</Screen>
				</div>
				<FooterSection />
			</div>
		);
	}

	if (partyFound === false) {
		return (
			<div className="flex flex-col flex-1">
				<div className="flex-1">
					<Screen>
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
					</Screen>
				</div>
				<FooterSection />
			</div>
		);
	}

	return (
		<div className="flex flex-col flex-1">
			<div className="flex-1">
				<Screen>
					<Top>
						<p className="m-0 px-4 pt-4 text-center text-sm font-bold text-muted">
							Send the code or this page's link to your friends. You need at least 3 people to play.
						</p>
						<Card cardType={LINK} link={partyCode} />
					</Top>
					<Bottom>
						<Title text="Players Joined" />
						<form className="mx-auto text-center max-w-[20rem]" onSubmit={handleFormSubmit}>
							<PlayerList players={state.players} joined={state.joined} className="center"
								playerIDs={state.playerIDs} currentPlayerID={state.currentPlayerID}
								onRemove={state.joined && isHost ? setRemovingID : undefined}
								onChange={updatePlayerName} />
							{state.notice && (
								<p role="status" className="m-0 mb-3 flex items-start gap-2 text-left text-paper">
									<span className="shrink-0 font-mono font-bold text-xs bg-riso-yellow text-ink px-1.5 py-0.5 rounded-sm">HEADS UP</span>
									<span className="min-w-0 break-words">{state.notice}</span>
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
						<Footer>
							{state.players.length < 3 ? 'Need at least 3 players to start game' : 'Ready to start Game!'}
						</Footer>
					</Bottom>
				</Screen>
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
			/>
		</div>
	);
};

export default StartGameScreen;
