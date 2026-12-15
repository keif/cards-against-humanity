import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Import SharedComponents
import Bottom from '@/components/Bottom/Bottom';
import CardCarousel, { RANK_LABELS } from '@/components/CardCarousel/CardCarousel';
import DropCardSpace from '@/components/DropCardSpace/DropCardSpace';
import Footer from '@/components/Footer/Footer';
import HeaderMenu from '@/components/HeaderMenu/HeaderMenu';
import Scoreboard from '@/components/Scoreboard/Scoreboard';
import Button from '@/components/Button/Button';
import ConfirmDialog, { ConfirmDialogProps } from '@/components/ConfirmDialog/ConfirmDialog';
import Screen from '@/components/Screen/Screen';
import Status from '@/components/Status/Status';
import Top from '@/components/Top/Top';

// Import Helper Libraries
import { ROUTE_PARAM } from '@/App';
import { discardCard, endGameWithHaiku, endRound, restartGame, getPlayerRoundState, judgeRankCards, judgeSelectCard, leaveParty, newGameState, offCardDiscarded, onCardDiscarded, onResync, playCard, rebootHand, removePlayer, requestPlayerRoundState } from '@/api';
import { A, CardProps, Q, plainText } from '@/components/Card/Card';
import { ELIMINATION_VOTING, HAIKU_CARD_ID, JUDGE_SELECTING, JUDGE_WAITING, PLAYER_SELECTING, VIEWING_WINNER } from '@/constants/constants';
import { DndProvider } from 'react-dnd';
import { useNavigate, useParams } from 'react-router-dom';
import { DraggedCard, GameConfig, ItemTypes, PlayerInfo } from '@/types';
import { trackEvent } from '@/utils/analytics';
import { loadDndBackend, touchBackendOptions } from '@/utils/dndBackend';
import type { BackendFactory } from 'dnd-core';

type RoundTypes = 'judge-selecting' | 'judge-waiting' | 'player-selecting' | 'player-waiting' | 'viewing-winner' | 'elimination-voting';
type RoleTypes = 'player' | 'judge';

export interface RoundInterface {
	cards: CardProps[];
	notice?: string; // why the last round ended early, e.g. the judge left
	currentPlayerName?: string;
	currentPlayerID?: number;
	directions: string;
	gameConfig?: GameConfig;
	headerText: string;
	otherPlayerCards: CardProps[],
	playerChoice: CardProps | null;
	QCard: CardProps;
	roundState: RoundTypes;
	roundRole: RoleTypes;
	roundJudge: PlayerInfo;
	roundNum: number;
	timeLeft?: number;
	eliminatedCards?: number[]; // Survival of the Fittest: eliminated card IDs
	eliminationRound?: number; // Survival of the Fittest: current elimination round number
	winner: string,
	winningCard: CardProps | null,
	winningCards?: CardProps[] | null, // All cards from winning player (for multi-card submissions)
	rankings?: Array<{ name: string; points: number; cards: CardProps[] }>; // Serious Business: best first
	playerScores?: Array<{ name: string; score: number; pID: number }>;
	gameWinners?: string[] | null; // set once the game is over; ties share the win
	gameNum?: number; // which game this party is on; a rematch restarts round numbers at 1
	hostName?: string; // who can start a rematch
	isHost?: boolean;
}

// Serious Business: the judge ranks this many answers (three, or all of them when fewer were played).
export const answersToRank = (played: CardProps[]): number =>
	Math.min(3, new Set(played.map(card => card.owner?.pID ?? card.id)).size);

// Tapping an answer adds it to the ranking in the next place; tapping a ranked answer takes it out.
// One card stands for its player's whole answer, so a Pick 2 pair can only be ranked once.
export const toggleRanking = (ranking: number[], cardID: number, played: CardProps[]): number[] => {
	const ownerOf = (id: number) => played.find(card => card.id === id)?.owner?.pID;
	const owner = ownerOf(cardID);
	if (ranking.some(id => ownerOf(id) === owner)) return ranking.filter(id => ownerOf(id) !== owner);
	if (ranking.length >= answersToRank(played)) return ranking;
	return [...ranking, cardID];
};

// "Bob wins the game!", or "Alice and Bob tie!" / "Alice, Bob and Cath tie!" when the top score is shared.
export const gameOverHeadline = (winners: string[]): string => {
	if (winners.length === 1) return `${winners[0]} wins the game!`;
	return `${winners.slice(0, -1).join(', ')} and ${winners[winners.length - 1]} tie!`;
};

// How long a round's notice stays up.
export const NOTICE_MS = 8000;

const PlayerSelectionScreen = () => {
	const { partyCode } = useParams<ROUTE_PARAM>();
	const navigate = useNavigate();
	const [timeLeft, setTimeLeft] = useState(0);
	const [serverTimeLeft, setServerTimeLeft] = useState(0); // Track server's timeLeft separately
	const [dndBackend, setDndBackend] = useState<BackendFactory | null>(null);
	const [isTouchDevice, setIsTouchDevice] = useState(false);
	const [droppedCards, setDroppedCards] = useState<CardProps[]>([]); // Cards in drop zone
	const [scoreboardOpen, setScoreboardOpen] = useState(false);
	const [copied, setCopied] = useState(false);
	const [discardNotification, setDiscardNotification] = useState<{ playerName: string; cardText: string } | null>(null);
	const [timeoutNotification, setTimeoutNotification] = useState<{ message: string; submittedCount: number; totalCount: number } | null>(null);
	const [restartRefusal, setRestartRefusal] = useState<string | null>(null); // why Play again didn't start a game
	const [noticeVisible, setNoticeVisible] = useState(false);
	const [removeRefusal, setRemoveRefusal] = useState<string | null>(null); // why the host couldn't remove someone
	const [selectedVoteCardId, setSelectedVoteCardId] = useState<number | null>(null); // Track voted card in God is Dead mode
	const [ranking, setRanking] = useState<number[]>([]); // Serious Business: the judge's picks so far, best first
	const rankingRoundRef = useRef(''); // which game and round the ranking belongs to
	const previousRoundRef = useRef<{ gameNum?: number; roundNum: number; roundState: string; eliminationRound?: number }>({ roundNum: 0, roundState: '', eliminationRound: undefined });
	const timerRef = useRef<number | null>(null);
	const timeoutDetectedRef = useRef(false);

	if (!partyCode) {
		navigate(`/join`);
	}

	// roundRole: player
	// roundState:
	//    player-selecting -> player-waiting -> judge-selecting -> viewing-winner -> [player-selecting | judge-selecting]
	//
	// roundRole: judge
	// roundState
	//    judge-waiting -> judge-selecting -> viewing-winner -> [player-selecting]

	const [state, setState] = useState<RoundInterface>({
		// get these on getRoundState
		currentPlayerName: '',
		roundState: 'viewing-winner',  // player-selecting | player-waiting | judge-selecting | viewing-winner
		roundRole: 'judge', // player | judge
		roundJudge: {
			cards: [],
			name: 'Keith',
			pID: 0,
			roundState: '',
			type: '',
		},
		roundNum: 0,
		QCard: {
			cardType: Q,
			text: `Join the game with party code ${partyCode} before playing`,
			id: 69
		},
		cards: [
			{
				cardType: A,
				id: 0,
				text: 'Hey dummy!',
			},
			{
				cardType: A,
				id: 1,
				text: 'Join the game from the home screen before starting!',
			}
		],
		// these should be set implicitly based on above state
		directions: 'Waiting for other Players',
		headerText: 'Join game before playing',

		// this is set when user selects a card
		playerChoice: null,

		// these are set for everyone as everyone is selecting their own cards
		otherPlayerCards: [
			{
				cardType: A,
				text: '(Salman\'s Card)',
				id: 10,
				owner: {
					name: 'Salman',
					pID: 2
				}
			},
			{
				cardType: A,
				text: '(Reza\'s Card)',
				id: 11,
				owner: {
					name: 'Reza',
					pID: 1
				}
			}
		],
		winner: '',
		// this is set when judge selects a card
		winningCard: { // type=Card || null
			cardType: A,
			id: 42,
			text: `Go to localhost:3000/game/${partyCode}`,
		},
		playerScores: [],
	});

	// Load DnD backend dynamically based on device type
	useEffect(() => {
		const isTouch = !!("ontouchstart" in window);
		setIsTouchDevice(isTouch);

		loadDndBackend().then(backend => {
			// Wrap in function to prevent React from treating it as a state updater
			setDndBackend(() => backend);
		});
	}, []);

	useEffect(() => {
		const newState = (roundState: RoundInterface | null) => {
			if (roundState == null) {
				// Check if player was previously in this game
				const storedPartyCode = localStorage.getItem('cah_party_code');
				const storedName = localStorage.getItem('cah_player_name');

				// If they were in this party, redirect to lobby to check status
				if (storedPartyCode === partyCode && storedName) {
					navigate(`/join/${partyCode}`);
				} else if (partyCode === 'join') {
					navigate(`/join`);
				} else {
					navigate(`/join/${partyCode}`);
				}
				return;
			}
			let headerText;
			let directions = '';
			const isGodIsDeadMode = roundState.gameConfig?.enabledRules?.godIsDead;
			const isSurvivalMode = roundState.gameConfig?.enabledRules?.survivalOfTheFittest;
			const isSeriousBusiness = roundState.gameConfig?.enabledRules?.seriousBusiness;

			if (roundState.gameWinners?.length) {
				headerText = gameOverHeadline(roundState.gameWinners);
				directions = roundState.winner
					? `${roundState.winner} took the last round. Tap your score to see the final standings.`
					: 'Nobody played the last round. Tap your score to see the final standings.';
			} else if (roundState.roundState === VIEWING_WINNER) {
				headerText = `${roundState.winner} Won!`;
				directions = '';
			} else if (roundState.roundState === ELIMINATION_VOTING) {
				// Survival of the Fittest: Elimination voting
				const remainingCards = roundState.otherPlayerCards.filter(
					card => card.id !== undefined && !roundState.eliminatedCards?.includes(card.id)
				).length;
				headerText = `Elimination Round ${roundState.eliminationRound}`;
				directions = `Vote to eliminate the weakest card (${remainingCards} remaining)`;
			} else if (isGodIsDeadMode && roundState.roundState === JUDGE_SELECTING) {
				// God is Dead: Everyone votes
				headerText = 'Everyone Votes!';
				directions = 'Click the winning card to vote';
			} else if ((isSurvivalMode || isGodIsDeadMode) && (roundState.roundState === 'player-selecting' || roundState.roundState === 'player-waiting')) {
				// No Card Czar in either mode: everyone submits (the judge branch below would say "Judge is the Judge")
				const numCards = roundState.QCard?.numAnswers || 1;
				headerText = isGodIsDeadMode ? 'God is Dead' : 'Survival of the Fittest';
				if (roundState.roundState === 'player-selecting') {
					directions = numCards > 1 ? `Pick ${numCards} Cards` : 'Choose one Card';
					// Replaces the old Survival banner, which covered the drop slot for the whole phase.
					if (isSurvivalMode) directions += '. Then everyone votes cards out.';
				} else {
					directions = 'Waiting for all players to submit cards';
				}
			} else if (roundState.roundRole === 'judge') {
				headerText = `You are the Judge`;
				if (roundState.roundState === 'judge-waiting') directions = 'Waiting for players to choose Cards';
				else if (roundState.roundState === JUDGE_SELECTING) {
					if (isSeriousBusiness) directions = `${isTouchDevice ? 'Tap' : 'Choose'} your top ${answersToRank(roundState.otherPlayerCards ?? [])}, best first`;
					else directions = isTouchDevice ? 'Tap your favorite card' : 'Choose your favorite card';
				}
			} else {
				headerText = `${roundState.roundJudge?.name || 'Judge'} is the Judge`;
				if (roundState.roundState === 'player-selecting') {
					const numCards = roundState.QCard?.numAnswers || 1;
					if (isTouchDevice) {
						directions = numCards > 1 ? `Tap ${numCards} Cards` : 'Tap a Card';
					} else {
						directions = numCards > 1 ? `Pick ${numCards} Cards` : 'Choose one Card';
					}
				} else if (roundState.roundState === 'player-waiting') {
					directions = 'Waiting for other players';
				} else if (roundState.roundState === JUDGE_SELECTING) {
					directions = `${roundState.roundJudge?.name || 'Judge'} is ${isSeriousBusiness ? 'ranking the top answers' : 'choosing their favorite'}`;
				}
			}

			console.log('🎮 Game State Update:', {
				roundState: roundState.roundState,
				roundRole: roundState.roundRole,
				gameConfig: roundState.gameConfig,
				hasRebootingRule: roundState.gameConfig?.enabledRules?.rebootingTheUniverse,
				hasNeverHaveIEver: roundState.gameConfig?.enabledRules?.neverHaveIEver
			});

			setState({
				...state,
				currentPlayerName: roundState.currentPlayerName,
				currentPlayerID: roundState.currentPlayerID,
				gameConfig: roundState.gameConfig,
				QCard: roundState.QCard,
				cards: roundState.cards,
				otherPlayerCards: roundState.otherPlayerCards,
				roundNum: roundState.roundNum,
				roundRole: roundState.roundRole,
				roundJudge: roundState.roundJudge,
				headerText,
				roundState: roundState.roundState,
				winner: roundState.winner,
				winningCard: roundState.winningCard,
				winningCards: roundState.winningCards,
				rankings: roundState.rankings,
				playerScores: roundState.playerScores,
				gameWinners: roundState.gameWinners,
				gameNum: roundState.gameNum,
				hostName: roundState.hostName,
				isHost: roundState.isHost,
				eliminatedCards: roundState.eliminatedCards,
				eliminationRound: roundState.eliminationRound,
				notice: roundState.notice,
				directions
			});

			// Clear vote selection when round state changes or elimination round changes
			if (roundState.roundState !== JUDGE_SELECTING && roundState.roundState !== ELIMINATION_VOTING) {
				setSelectedVoteCardId(null);
				setRanking([]);
			} else {
				// A reconnect can jump straight into a later round's judging. Played cards go back in
				// the deck, so an old pick's ID can turn up again: start over when the round changes,
				// and within a round keep only picks that are still answers.
				const roundKey = `${roundState.gameNum}:${roundState.roundNum}`;
				const inRound = new Set((roundState.otherPlayerCards ?? []).map(card => card.id));
				const sameRound = rankingRoundRef.current === roundKey;
				rankingRoundRef.current = roundKey;
				setRanking(prev => sameRound ? prev.filter(id => inRound.has(id)) : []);
			}
			// Clear vote selection when elimination round number changes (new elimination round started)
			if (roundState.roundState === ELIMINATION_VOTING) {
				const eliminationRoundChanged = roundState.eliminationRound !== previousRoundRef.current.eliminationRound;
				if (eliminationRoundChanged) {
					setSelectedVoteCardId(null);
					previousRoundRef.current.eliminationRound = roundState.eliminationRound;
				}
			}

			// Only clear selected cards when the round (or, after a rematch, the game) or its state changes.
			// Round numbers restart at 1 in a rematch, so a 1-round game followed by round 1 needs gameNum.
			const roundChanged = roundState.roundNum !== previousRoundRef.current.roundNum || roundState.gameNum !== previousRoundRef.current.gameNum;
			const stateChanged = roundState.roundState !== previousRoundRef.current.roundState;

			if (roundChanged || stateChanged) {
				setDroppedCards([]); // Clear dropped cards on round change
				setTimeoutNotification(null); // Clear timeout notification on state change
				previousRoundRef.current = {
					gameNum: roundState.gameNum,
					roundNum: roundState.roundNum ?? 0,
					roundState: roundState.roundState ?? '',
					eliminationRound: roundState.eliminationRound
				};
			}

			// Update server timeLeft when received
			if (roundState?.timeLeft !== undefined) {
				setServerTimeLeft(roundState.timeLeft);
				setTimeLeft(roundState.timeLeft);
			}
		};

		if (partyCode) {
			// ask server to send current gameStateEvents
			const stopRoundState = getPlayerRoundState(partyCode, newState);
			// subscribe to newGameState events
			const stopGameUpdates = newGameState(partyCode);
			// After a reconnect or wake, fetch the round again: updates sent while offline are gone.
			const stopResync = onResync(() => requestPlayerRoundState(partyCode));
			// Leaving the game screen leaves the party room too, so a tab that moved on doesn't
			// keep getting this party's updates or keep the party from being cleaned up as idle.
			return () => {
				stopResync();
				stopGameUpdates();
				stopRoundState();
				leaveParty(partyCode);
			};
		}
	}, []);

	// The notice sits over the prompt, so it gives way once there's been time to read it.
	useEffect(() => {
		setNoticeVisible(!!state.notice);
		if (!state.notice) return;
		const timer = setTimeout(() => setNoticeVisible(false), NOTICE_MS);
		return () => clearTimeout(timer);
	}, [state.notice, state.roundNum, state.gameNum]);

	// Listen for card discard notifications (Never Have I Ever)
	useEffect(() => {
		onCardDiscarded((data) => {
			setDiscardNotification(data);
			// Auto-hide after 5 seconds
			setTimeout(() => {
				setDiscardNotification(null);
			}, 5000);
		});

		return () => {
			offCardDiscarded();
		};
	}, []);

	// Players who have played an answer so far. On Pick 2/3 prompts each answer is several cards, so count owners, not cards.
	const answersIn = useMemo(
		() => new Set((state.otherPlayerCards ?? []).map(card => card.owner?.pID ?? card.id)).size,
		[state.otherPlayerCards]
	);

	// Handle timeout event - show notification about which players didn't submit
	const handleTimeout = useMemo(() => () => {
		// Only show timeout notification if we're in a submitting state
		if (state.roundState === PLAYER_SELECTING || state.roundState === 'player-waiting') {
			// God is Dead and Survival of the Fittest have no judge, so everyone plays (same rule as the server).
			const rules = state.gameConfig?.enabledRules;
			const hasJudge = !(rules?.godIsDead || rules?.survivalOfTheFittest);
			const totalPlayers = (state.playerScores?.length || 0) - (hasJudge ? 1 : 0);

			if (answersIn < totalPlayers) {
				setTimeoutNotification({
					message: "Time's Up!",
					submittedCount: answersIn,
					totalCount: totalPlayers
				});

				// Auto-hide notification after 5 seconds
				setTimeout(() => setTimeoutNotification(null), 5000);
			}
		}
	}, [state.roundState, state.playerScores, state.gameConfig, answersIn]);

	// Separate useEffect to manage countdown timer
	useEffect(() => {
		// Clear any existing timer
		if (timerRef.current) {
			clearInterval(timerRef.current);
			timerRef.current = null;
		}

		// Reset timeout detection when server time changes
		if (serverTimeLeft > 0) {
			timeoutDetectedRef.current = false;
		}

		// Initialize timeLeft from server
		setTimeLeft(serverTimeLeft);

		// Only start countdown if there's time left
		if (serverTimeLeft > 0) {
			timerRef.current = window.setInterval(() => {
				setTimeLeft(prev => {
					if (prev <= 1) {
						if (timerRef.current) {
							clearInterval(timerRef.current);
							timerRef.current = null;
						}
						// Trigger timeout notification only once
						if (!timeoutDetectedRef.current) {
							timeoutDetectedRef.current = true;
							handleTimeout();
						}
						return 0;
					}
					return prev - 1;
				});
			}, 1000);
		}

		// Cleanup on unmount or when serverTimeLeft changes
		return () => {
			if (timerRef.current) {
				clearInterval(timerRef.current);
				timerRef.current = null;
			}
		};
	}, [serverTimeLeft, handleTimeout]);

	// called after viewing-winner, resets state and gets new state from server. Begins new round
	const restoreScreen = () => {
		if (partyCode) {
			endRound(partyCode);
		}
	};

	// Copy party URL to clipboard
	const handleCopyLink = async () => {
		const url = window.location.href;
		try {
			await navigator.clipboard.writeText(url);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch (err) {
			console.error('Failed to copy:', err);
		}
	};

	// Submit dropped cards
	const handleSubmitCards = () => {
		if (!partyCode || droppedCards.length === 0) {
			return;
		}

		const numCardsRequired = state.QCard?.numAnswers || 1;
		if (droppedCards.length !== numCardsRequired) {
			return;
		}

		// Submit cards (extract IDs)
		const cardIds = droppedCards.map(c => c.id).filter((id): id is number => id !== undefined);
		playCard(partyCode, cardIds);
		// Clear dropped cards
		setDroppedCards([]);
	};

	// Group cards by player for judge view - returns structured groups
	const groupCardsByPlayerStructured = (cards: CardProps[]) => {
		const grouped: { [pID: number]: CardProps[] } = {};

		// Group cards by player ID
		cards.forEach(card => {
			const pID = card.owner?.pID;
			if (pID !== undefined) {
				if (!grouped[pID]) {
					grouped[pID] = [];
				}
				grouped[pID].push(card);
			}
		});

		// Object keys come back in seat order, which would show who played what. Hands are dealt from
		// a shuffled deck, so card ID order gives nothing away, and it's the same on every screen.
		return Object.keys(grouped).map(pIDStr => {
			const pID = parseInt(pIDStr);
			return {
				playerID: pID,
				playerName: grouped[pID][0]?.owner?.name,
				cards: grouped[pID]
			};
		}).sort((a, b) => (a.cards[0].id ?? 0) - (b.cards[0].id ?? 0));
	};

	// Drop handler for react-dnd (receives dropped item with id)
	const handleCardDrop = (item: DraggedCard) => {
		console.log('🎯 handleCardDrop called', { item, partyCode, roundState: state.roundState });

		if (!partyCode || !item || !item.id) {
			console.log('❌ Early return: missing data');
			return;
		}

		// God is Dead: All players can vote during judge-selecting phase
		const isGodIsDeadVoting = state.gameConfig?.enabledRules?.godIsDead && state.roundState === JUDGE_SELECTING;

		// Survival of the Fittest: All players can vote during elimination-voting phase
		const isEliminationVoting = state.roundState === ELIMINATION_VOTING;

		console.log('🔍 Vote check', { isEliminationVoting, isGodIsDeadVoting, playerChoice: state.playerChoice });

		// Check if player can drop a card (skip check for elimination voting and God is Dead voting)
		if (state.playerChoice != null && !isEliminationVoting && !isGodIsDeadVoting) {
			console.log('❌ Blocked: already selected a card');
			return; // Already selected a card
		}

		if (state.gameConfig?.enabledRules?.seriousBusiness && state.roundState === JUDGE_SELECTING && state.roundRole === 'judge') {
			setRanking(prev => toggleRanking(prev, item.id, state.otherPlayerCards));
		} else if (isEliminationVoting) {
			console.log('✅ Elimination voting - calling judgeSelectCard', item.id);
			// Elimination voting: everyone votes to eliminate
			setSelectedVoteCardId(item.id); // Track which card was selected
			judgeSelectCard(partyCode, item.id); // Reuse same endpoint
		} else if ((state.roundState === JUDGE_SELECTING && state.roundRole === 'judge') || isGodIsDeadVoting) {
			// Judge selecting winner card OR everyone voting (God is Dead)
			setSelectedVoteCardId(item.id); // Track which card was selected
			judgeSelectCard(partyCode, item.id);
			if (state.roundRole === 'judge') trackEvent('round_judged');
		} else if (state.roundState === PLAYER_SELECTING && state.roundRole === 'player') {
			const numCardsRequired = state.QCard?.numAnswers || 1;

			// Find the card from hand
			const card = state.cards.find(c => c.id === item.id);
			if (!card) return;

			if (numCardsRequired > 1) {
				// Multi-card: add to drop zone if not already there and not at max
				setDroppedCards(prev => {
					if (prev.some(c => c.id === item.id)) {
						return prev; // Already dropped
					}
					if (prev.length >= numCardsRequired) {
						return prev; // Already at max
					}
					return [...prev, card];
				});
			} else {
				// Single card - submit immediately
				playCard(partyCode, item.id);
			}
		}
	};

	// Handler for removing card from drop zone (drag back to hand)
	const handleCardRemove = (item: DraggedCard) => {
		if (!item || !item.id) {
			return;
		}
		setDroppedCards(prev => prev.filter(c => c.id !== item.id));
	};

	// In-app confirmation for house-rule actions (replaces window.confirm). Only the action is
	// stored; the dialog text is built from the latest state on every render, and the dialog
	// closes itself if the action stops being allowed (round ends, role changes, points spent).
	type PendingAction = { kind: 'discard'; cardID: number } | { kind: 'reboot' } | { kind: 'haiku' } | { kind: 'remove'; pID: number };
	const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
	const closeConfirm = useCallback(() => setPendingAction(null), []);

	const rules = state.gameConfig?.enabledRules;
	const isSelectingPlayer = state.roundState === PLAYER_SELECTING && state.roundRole === 'player';
	const currentScore = state.playerScores?.find(p => p.name === state.currentPlayerName)?.score ?? 0;

	// Not once the game is over: taking out a winner would undo the result.
	const canRemovePlayers = !!state.isHost && !state.gameWinners?.length;

	const confirmDialog = ((): Omit<ConfirmDialogProps, 'onCancel'> | null => {
		if (!pendingAction || !partyCode) return null;
		const run = (action: () => void) => () => { action(); setPendingAction(null); };
		switch (pendingAction.kind) {
			case 'discard':
				if (!rules?.neverHaveIEver || !isSelectingPlayer || !state.cards.some(c => c.id === pendingAction.cardID)) return null;
				return {
					title: 'Discard this card?',
					message: 'You get a new random card, and everyone hears that you didn\'t understand it.',
					confirmLabel: 'Discard it',
					onConfirm: run(() => discardCard(partyCode, pendingAction.cardID)),
				};
			case 'reboot': {
				if (!rules?.rebootingTheUniverse || !isSelectingPlayer || currentScore === 0) return null;
				const after = currentScore - 1;
				return {
					title: 'Trade a point?',
					message: `You get a completely new hand and go from ${currentScore} to ${after} ${after === 1 ? 'point' : 'points'}.`,
					confirmLabel: 'Trade it',
					onConfirm: run(() => rebootHand(partyCode)),
				};
			}
			case 'haiku':
				if (!rules?.happyEnding || state.QCard?.id === HAIKU_CARD_ID) return null;
				return {
					title: 'End with a haiku?',
					message: 'This is the last round. Everyone plays three cards as a haiku, then the game ends.',
					confirmLabel: 'End the game',
					onConfirm: run(() => endGameWithHaiku(partyCode)),
				};
			case 'remove': {
				const player = state.playerScores?.find(p => p.pID === pendingAction.pID);
				if (!canRemovePlayers || !player) return null;
				return {
					title: `Remove ${player.name}?`,
					message: (state.playerScores?.length ?? 0) <= 3 && state.QCard?.id !== HAIKU_CARD_ID
						? 'They can\'t rejoin this party. That leaves fewer than 3 players, so everyone goes back to the lobby. Scores are saved.'
						: 'They can\'t rejoin this party. The game goes on without them.',
					confirmLabel: 'Remove them',
					onConfirm: run(() => { setRemoveRefusal(null); removePlayer(partyCode, player.pID, setRemoveRefusal); }),
				};
			}
		}
	})();

	// Drop an action that is no longer allowed, so it can't come back if state flips back.
	useEffect(() => {
		if (pendingAction && !confirmDialog) setPendingAction(null);
	}, [pendingAction, confirmDialog]);

	// Handler for discarding a card (Never Have I Ever rule)
	const handleDiscardCard = (cardID: number) => {
		if (partyCode && cardID !== undefined && rules?.neverHaveIEver && isSelectingPlayer) {
			setPendingAction({ kind: 'discard', cardID });
		}
	};

	// Handler for rebooting hand (Rebooting the Universe rule). The button is disabled at 0 points.
	const handleRebootHand = () => {
		if (partyCode && rules?.rebootingTheUniverse && isSelectingPlayer && currentScore > 0) {
			setPendingAction({ kind: 'reboot' });
		}
	};

	// Handler for ending game with haiku (Happy Ending rule)
	const handleEndGameWithHaiku = () => {
		if (partyCode && rules?.happyEnding) {
			setPendingAction({ kind: 'haiku' });
		}
	};

	// Filter cards in hand to exclude dropped cards
	const cardsInHand = useMemo(() => {
		return state.cards.filter(card =>
			!droppedCards.some(dropped => dropped.id === card.id)
		);
	}, [state.cards, droppedCards]);

	// Don't render until DnD backend is loaded
	if (!dndBackend) {
		return <div>Loading...</div>;
	}

	return (
		<Screen>
			{confirmDialog && <ConfirmDialog {...confirmDialog} onCancel={closeConfirm} />}

			{/* Short-lived notices stack under the header. pointer-events-none lets drags reach the
			    drop slot underneath. Survival of the Fittest uses the header and status line instead. */}
			<div className="fixed top-[68px] inset-x-0 z-40 flex flex-col items-center gap-2 px-4 pointer-events-none">
			{/* Never Have I Ever discard notification */}
			{discardNotification && (
				<div className="bg-paper text-ink px-5 py-4 rounded-lg shadow-card w-full max-w-md" role="status">
					<div>
						<span className="inline-block font-mono font-bold text-xs tracking-[0.06em] px-2 py-0.5 rounded-sm text-ink mb-2 bg-pink">NEVER HAVE I EVER</span>
						<div className="text-base">
							<span className="font-bold">{discardNotification.playerName}</span> shamefully admits they don't understand:
						</div>
						<div className="card-text text-base mt-2 bg-paper-shade px-3 py-2 rounded-sm">
							"{plainText(discardNotification.cardText)}"
						</div>
						<div className="text-xs mt-2 text-ink-muted">What a disgrace.</div>
					</div>
				</div>
			)}

			{/* Why the last round ended early (e.g. the judge left), or who the host just removed */}
			{noticeVisible && state.notice && state.roundState !== VIEWING_WINNER && (
				// A panel, so tint and border rather than a shadow (DESIGN.md "Elevation & Depth").
				<div className="bg-table-raised border border-table-line text-paper px-5 py-4 rounded-lg w-full max-w-md" role="status">
					<span className="inline-block font-mono font-bold text-xs tracking-[0.06em] px-2 py-0.5 rounded-sm text-ink mb-2 bg-riso-yellow">HEADS UP</span>
					<div className="text-base font-bold">{state.notice}</div>
				</div>
			)}

			{/* Timeout notification */}
			{timeoutNotification && (
				<div className="bg-paper text-ink px-5 py-4 rounded-lg shadow-card w-full max-w-md" role="status">
					<div>
						<span className="inline-block font-mono font-bold text-xs tracking-[0.06em] px-2 py-0.5 rounded-sm text-ink mb-2 bg-riso-yellow">TIME'S UP</span>
						<div className="text-lg font-bold mb-1">{timeoutNotification.message}</div>
						<div className="text-base mb-1">
							Only {timeoutNotification.submittedCount} of {timeoutNotification.totalCount} players submitted cards
						</div>
						<div className="text-sm text-ink-muted">
							Playing on with the cards that made it in.
						</div>
					</div>
				</div>
			)}
			</div>

			{dndBackend && (
			<DndProvider backend={dndBackend} options={isTouchDevice ? touchBackendOptions : undefined}>
				<Top className={state.roundState === VIEWING_WINNER ? 'winner' : ''}>
					<HeaderMenu
						text={state.headerText}
						timeLeft={timeLeft}
						playerName={state.currentPlayerName}
						playerScore={state.playerScores?.find(p => p.name === state.currentPlayerName)?.score}
						onScoreClick={() => setScoreboardOpen(!scoreboardOpen)}
						gameConfig={state.gameConfig}
						// Hidden during the haiku round itself: the game is already ending.
						onEndGameWithHaiku={state.QCard?.id === HAIKU_CARD_ID || state.gameWinners?.length ? undefined : handleEndGameWithHaiku}
					/>
					<Scoreboard
						playerScores={state.playerScores || []}
						currentPlayerName={state.currentPlayerName}
						isOpen={scoreboardOpen}
						onClose={() => { setScoreboardOpen(false); setRemoveRefusal(null); }}
						currentPlayerID={state.currentPlayerID}
						onRemove={canRemovePlayers ? pID => setPendingAction({ kind: 'remove', pID }) : undefined}
						removeRefusal={removeRefusal}
					/>
					<DropCardSpace
						playersIn={answersIn}
						dropHandler={handleCardDrop}
						playerChoice={state.roundState === VIEWING_WINNER ? state.winningCard : state.playerChoice}
						winningCards={state.roundState === VIEWING_WINNER ? state.winningCards : null}
						droppedCards={droppedCards}
						QCard={state.QCard}
						roundRole={state.roundRole}
						roundState={state.roundState}
					/>
					{state.roundState === VIEWING_WINNER && state.rankings && state.rankings.length > 1 && (
						<ol className="list-none m-0 mt-4 px-4 py-0 mx-auto max-w-md text-paper" aria-label="Ranking">
							{state.rankings.map((entry, place) => (
								<li key={place} className="flex items-baseline gap-3 py-1.5 border-b border-table-line last:border-b-0">
									<span className="shrink-0 font-mono font-bold text-xs tracking-[0.06em] bg-riso-yellow text-ink px-2 py-0.5 rounded-sm">{RANK_LABELS[place]}</span>
									{/* Answers wrap rather than truncate (DESIGN.md "Long text"). */}
									<span className="flex-1 min-w-0 break-words">
										<span className="font-bold">{entry.name}</span>{' '}
										<span className="text-sm text-muted">{entry.cards.map(card => plainText(card.text ?? '')).join(' / ')}</span>
									</span>
									<span className="shrink-0 font-mono font-bold">+{entry.points}</span>
								</li>
							))}
						</ol>
					)}
					{state.roundState === VIEWING_WINNER && (
						<div className="text-center mt-5">
							{state.gameWinners?.length ? (
								<>
									<div className="flex flex-wrap justify-center gap-3">
										{state.isHost && <Button onClick={() => { setRestartRefusal(null); if (partyCode) restartGame(partyCode, setRestartRefusal); }} text="Play again" />}
										{/* A full page load, not a route change: it closes this socket, so the party sees the
										    player leave and hosting passes to someone still here. */}
										<button
											type="button"
											onClick={() => window.location.assign('/')}
											className="min-w-[182px] h-[52px] px-6 font-sans font-bold text-[17px] bg-transparent text-paper border-2 border-table-line rounded-lg cursor-pointer hover:border-muted transition-colors"
										>
											Back to home
										</button>
									</div>
									{state.isHost && restartRefusal && (
										<p className="mt-3 mb-0 text-paper font-mono text-sm" role="alert">{restartRefusal}</p>
									)}
									{!state.isHost && state.hostName && (
										<p className="mt-3 mb-0 text-paper font-mono text-sm" aria-live="polite">
											Waiting for {state.hostName} to start another game.
										</p>
									)}
								</>
							) : <Button className="mx-auto" onClick={restoreScreen} text="Next round" />}
						</div>
					)}
				</Top>
				<Bottom>
					<Status message={state.directions} />
					{state.gameConfig?.enabledRules?.seriousBusiness && state.roundState === JUDGE_SELECTING && state.roundRole === 'judge' && (
						<div className="text-center p-2.5">
							<span className="mr-2.5 text-paper font-mono font-bold">
								Ranked: {ranking.length} / {answersToRank(state.otherPlayerCards)}
							</span>
							{ranking.length === answersToRank(state.otherPlayerCards) && (
								<Button className="mx-auto mt-2" onClick={() => { if (!partyCode) return; judgeRankCards(partyCode, ranking); trackEvent('round_judged'); }} text="Lock in ranking" />
							)}
						</div>
					)}
					{state.roundState === PLAYER_SELECTING && state.roundRole === 'player' && (state.QCard?.numAnswers || 1) > 1 && (
						<div className="text-center p-2.5">
							{droppedCards.length > 0 && (
								<span className="mr-2.5 text-paper font-mono font-bold">
									Cards Played: {droppedCards.length} / {state.QCard?.numAnswers || 1}
								</span>
							)}
							{droppedCards.length === (state.QCard?.numAnswers || 1) && (
								<Button className="mx-auto mt-2" onClick={handleSubmitCards} text="Play these cards" />
							)}
						</div>
					)}
					{state.roundState === PLAYER_SELECTING && state.roundRole === 'player' && state.gameConfig?.enabledRules?.rebootingTheUniverse && (
						<div className="text-center p-2.5">
							<button
								onClick={handleRebootHand}
								className="px-5 min-h-[48px] text-base font-bold bg-transparent text-paper border-2 border-table-line rounded-lg cursor-pointer hover:border-muted transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
								disabled={!state.playerScores?.find(p => p.name === state.currentPlayerName)?.score}
								title={
									state.playerScores?.find(p => p.name === state.currentPlayerName)?.score
										? 'Trade 1 point for a completely new hand'
										: 'You need at least 1 point to use this'
								}
							>
								Trade a point for a new hand ({currentScore} {currentScore === 1 ? 'pt' : 'pts'})
							</button>
						</div>
					)}
					<CardCarousel
						cards={
							state.roundState === JUDGE_SELECTING || state.roundState === ELIMINATION_VOTING
								? undefined
								: state.roundState === JUDGE_WAITING
									? []
									: cardsInHand
						}
						cardGroups={
							state.roundState === JUDGE_SELECTING || state.roundState === ELIMINATION_VOTING
								? groupCardsByPlayerStructured(state.otherPlayerCards)
								: undefined
						}
						onCardClick={
							state.roundState === JUDGE_SELECTING || state.roundState === ELIMINATION_VOTING
								? (id: number) => handleCardDrop({ id, type: ItemTypes.CARD })
								: (state.roundState === PLAYER_SELECTING && isTouchDevice)
									? (id: number) => handleCardDrop({ id, type: ItemTypes.CARD })
									: undefined
						}
						rankedCards={state.roundState === JUDGE_SELECTING ? ranking : undefined}
						selectedCards={
							selectedVoteCardId !== null
								? [selectedVoteCardId]
								: droppedCards.map(c => c.id).filter((id): id is number => id !== undefined)
						}
						eliminatedCards={state.roundState === ELIMINATION_VOTING ? state.eliminatedCards : undefined}
						onCardRemove={handleCardRemove}
						onCardDiscard={
							state.gameConfig?.enabledRules?.neverHaveIEver &&
							state.roundState === PLAYER_SELECTING &&
							state.roundRole === 'player'
								? handleDiscardCard
								: undefined
						}
					/>
					<Footer>
						<div className="flex items-center justify-center gap-2.5">
							<span>Party code <span className="font-mono tracking-[0.14em] text-riso-yellow">{partyCode}</span></span>
							<button
								onClick={handleCopyLink}
								className="bg-transparent border-0 cursor-pointer p-2.5 flex items-center text-paper transition-transform hover:scale-110"
								title="Copy link to clipboard"
								aria-label="Copy invite link"
							>
								{copied ? (
									<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#3DDC84" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
										<polyline points="20 6 9 17 4 12"></polyline>
									</svg>
								) : (
									<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
										<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
										<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
									</svg>
								)}
							</button>
							{copied && (
								<span className="text-success text-sm font-bold" aria-live="polite">
									Copied!
								</span>
							)}
						</div>
					</Footer>
				</Bottom>
			</DndProvider>
			)}
		</Screen>
	);
};

export default PlayerSelectionScreen;
