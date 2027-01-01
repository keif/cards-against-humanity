import { RoundInterface } from "@/Screens/PlayerSelectionScreen/PlayerSelectionScreen";
import type { Socket } from "socket.io-client";
import {
	LobbyStateResponse,
	PublicGameState,
	EightsState,
	EightsMove,
	FishAsk,
	FishState,
	CommunityCardsResponse,
	VoteType,
	VoteStats,
	UserVote,
	SortOption,
	CardTypeFilter,
	ModeratorStats,
	BatchApproveResult,
	BatchRejectResult,
	RejectionReason,
	Deck,
	DeckInput,
	DeckReportReason,
	ReportedDeck
} from "@/types";
import { SERVER_URL } from "@/constants/serverUrl";

// Initialize session via HTTP request before connecting socket
// This ensures the session cookie is set before Socket.IO connects
let sessionInitialized = false;
const initializeSession = async () => {
	if (sessionInitialized) return;
	try {
		const response = await fetch(`${SERVER_URL}/session`, {
			credentials: 'include', // Send and receive cookies
			headers: {
				'Accept': 'application/json'
			}
		});
		const data = await response.json();
		console.log('🔑 Session initialized:', data.sessionID);
		sessionInitialized = true;
	} catch (error) {
		console.error('❌ Failed to initialize session:', error);
	}
};

// Lazy-load socket.io-client only when needed
let realSocket: Socket | null = null;
let initPromise: Promise<void> | null = null;

type SocketMethod = 'emit' | 'on' | 'off';

const callWithSocket = (method: SocketMethod, args: unknown[]) => {
	const invoke = () => {
		const implementation = realSocket?.[method];
		if (typeof implementation === 'function') {
			implementation.apply(realSocket, args as never);
		}
	};

	if (realSocket) {
		invoke();
		return;
	}

	if (!initPromise) {
		initPromise = initializeSocketConnection();
	}

	initPromise
		?.then(invoke)
		.catch((error) => {
			console.error('❌ Socket initialization failed:', error);
		});
};

const socket = {
	emit: (...args: unknown[]) => callWithSocket('emit', args),
	on: (...args: unknown[]) => callWithSocket('on', args),
	off: (...args: unknown[]) => callWithSocket('off', args),
} as Pick<Socket, SocketMethod>;

async function initializeSocketConnection() {
	// Dynamic import of socket.io-client (lazy-loaded)
	const { default: openSocket } = await import('socket.io-client');

	// Initialize session first
	await initializeSession();

	// Websocket first. The session cookie is already set by initializeSession, and the websocket
	// handshake sends it. Starting on polling and upgrading has a client-library race: if the
	// websocket closes mid-upgrade (server upgradeTimeout, 10s, on a slow network), engine.io-client
	// stays "upgrading", holds every outgoing message and stops polling, so the game freezes until
	// the ping timeout (about 85s). tryAllTransports falls back to polling when websockets are blocked.
	realSocket = openSocket(SERVER_URL, {
		transports: ['websocket', 'polling'],
		tryAllTransports: true,
		withCredentials: true, // Enable sending cookies
		autoConnect: true
	});

	// Set up event listeners
	let hasConnected = false;
	realSocket.on("connect", () => {
		console.log('✅ Connected to server with socket ID:', realSocket?.id);
		setConnected(true);
		// Updates sent while we were offline are gone; have the open screen fetch fresh state.
		if (hasConnected) resync();
		hasConnected = true;
	});

	realSocket.on("connect_error", (err: Error) => {
		console.error('❌ Connection error:', err.message);
		// tryAllTransports only falls back when the websocket errors. A websocket that hangs (some
		// proxies hold the Upgrade request) ends in the connect timeout instead, and every retry
		// would try websocket again, so retry on polling alone. Not polling-then-upgrade: the upgrade is
		// the step that can freeze, and a network slow enough to time out is where it does. A server
		// that is down errors rather than timing out, so a deploy doesn't move everyone to polling.
		if (err.message === 'timeout' && realSocket) {
			realSocket.io.opts.transports = ['polling'];
		}
	});

	realSocket.on("disconnect", (reason: string) => {
		console.log('🔌 Disconnected:', reason);
		setConnected(false);
	});

	realSocket.on("error", (error: { message: string }) => {
		console.error('⚠️  Server error:', error.message);
	});
}

// Reconnect handling. A screen registers how to refetch its state; that runs after the socket
// reconnects, and when the page becomes visible again, since a phone that slept can still look
// connected until the ping timeout (pingInterval + pingTimeout, about 85s) runs out.
const resyncHandlers = new Set<() => void>();
const resync = () => resyncHandlers.forEach(handler => handler());

export function onResync(handler: () => void): () => void {
	resyncHandlers.add(handler);
	return () => { resyncHandlers.delete(handler); };
}

if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible' && realSocket?.connected) resync();
	});
}

// Connection status for the "Reconnecting" banner. Starts true so nothing shows before the
// first connection; it only turns false after a connection drops.
let connected = true;
const connectionListeners = new Set<(connected: boolean) => void>();
const setConnected = (value: boolean) => {
	if (value === connected) return;
	connected = value;
	connectionListeners.forEach(listener => listener(value));
};

export function onConnectionChange(listener: (connected: boolean) => void): () => void {
	connectionListeners.add(listener);
	listener(connected);
	return () => { connectionListeners.delete(listener); };
}

// Host only, in the lobby or mid-game: remove a player, who can't rejoin this party.
// The server calls `onRefused` with the reason when nobody is removed.
export function removePlayer(partyCode: string, pID: number, onRefused: (message: string) => void) {
	socket.emit('removePlayer', partyCode, pID, onRefused);
}

// StartGameScreen
export function joinParty({ partyCode, name, gameConfig }: { partyCode: string; name: string; gameConfig?: import('./types').GameConfig }) {
	socket.emit('joinParty', { partyCode, name, gameConfig });
}

// Returns a function that removes the listener, so a closed lobby can't act on later replies.
export function getLobbyState(partyCode: string, cb: (response: LobbyStateResponse) => void): () => void {
	const handler = (response: LobbyStateResponse) => cb(response);
	socket.emit('getLobbyState', partyCode);
	socket.on('getLobbyState', handler);
	return () => socket.off('getLobbyState', handler);
}

// Ask again without adding another listener (getLobbyState's listener gets the reply).
export function requestLobbyState(partyCode: string) {
	socket.emit('getLobbyState', partyCode);
}

// The lobby closed: stop counting this tab as present in the party (see the server's leaveParty).
export function leaveParty(partyCode: string) {
	socket.emit('leaveParty', partyCode);
}

export function newLobbyState(partyCode: string): () => void {
	const handler = () => socket.emit('getLobbyState', partyCode);
	socket.on('newLobbyState', handler);
	return () => socket.off('newLobbyState', handler);
}

// The server reports refused requests (a bad name, a full deck, not the host) as 'error'.
export function onServerError(cb: (message: string) => void): () => void {
	const handler = (error?: { message?: string }) => { if (error?.message) cb(error.message); };
	socket.on('error', handler);
	return () => socket.off('error', handler);
}

// Sent after a join whose house rules arrived once the party already had them.
export function onHouseRulesIgnored(cb: () => void): () => void {
	socket.on('houseRulesIgnored', cb);
	return () => socket.off('houseRulesIgnored', cb);
}

export function startGame(partyCode: string) {
	socket.emit('startGame', partyCode);
}

export function onGameStarted(cb: (data: { partyCode: string }) => void) {
	socket.on('gameStarted', cb);
}

export function offGameStarted() {
	socket.off('gameStarted');
}

// TvScreen: follow a party without a seat. Refetches whenever the party changes, and after a
// reconnect. Returns a function that stops watching.
export function watchParty(partyCode: string, cb: (state: PublicGameState) => void): () => void {
	const ask = () => socket.emit('watchParty', partyCode);
	socket.on('watchParty', cb);
	const events = ['newGameState', 'newLobbyState', 'gameStarted'];
	events.forEach(event => socket.on(event, ask));
	const stopResync = onResync(ask);
	ask();
	return () => {
		socket.off('watchParty', cb);
		events.forEach(event => socket.off(event, ask));
		stopResync();
	};
}

// Turn-based games: refetches whenever the game changes, and after a reconnect. Null means no round
// for this player. Returns a function that stops listening.
const watchTurnGame = <State>(event: string) => (partyCode: string, cb: (state: State | null) => void): () => void => {
	const ask = () => socket.emit(event, partyCode);
	socket.on(event, cb);
	socket.on('newGameState', ask);
	const stopResync = onResync(ask);
	ask();
	return () => {
		socket.off(event, cb);
		socket.off('newGameState', ask);
		stopResync();
	};
};
export const watchEights = watchTurnGame<EightsState>('getEightsState');
export const watchFish = watchTurnGame<FishState>('getFishState');

// moveNum is from the state the player was looking at, so a double tap counts once.
export function eightsMove(partyCode: string, moveNum: number, move: EightsMove) {
	socket.emit('eightsMove', partyCode, moveNum, move);
}

export function eightsNextRound(partyCode: string, moveNum: number) {
	socket.emit('eightsNextRound', partyCode, moveNum);
}

export function fishAsk(partyCode: string, moveNum: number, ask: FishAsk) {
	socket.emit('fishAsk', partyCode, moveNum, ask);
}

// PlayerSelectionScreen

export function getPlayerRoundState(partyCode: string, cb: (roundState: RoundInterface | null) => void): () => void {
	const handler = (roundState: RoundInterface | null) => cb(roundState);
	socket.emit('getPlayerRoundState', partyCode);
	socket.on('getPlayerRoundState', handler);
	return () => socket.off('getPlayerRoundState', handler);
}

// Ask again without adding another listener (getPlayerRoundState's listener gets the reply).
export function requestPlayerRoundState(partyCode: string) {
	socket.emit('getPlayerRoundState', partyCode);
}

export function newGameState(partyCode: string): () => void {
	const handler = () => socket.emit('getPlayerRoundState', partyCode);
	socket.on('newGameState', handler);
	return () => socket.off('newGameState', handler);
}

export function playCard(partyCode: string, cardIDs: number | number[]) {
	socket.emit('playCard', partyCode, cardIDs);
}

export function judgeSelectCard(partyCode: string, cardID: number) {
	socket.emit('judgeSelectCard', partyCode, cardID);
}

// Serious Business: the judge's ranking, best first, one card per answer.
export function judgeRankCards(partyCode: string, cardIDs: number[]) {
	socket.emit('judgeRankCards', partyCode, cardIDs);
}

export function shuffleCards(partyCode: string, sourceIdx: number, destIdx: number) {
	socket.emit('shuffleCards', partyCode, sourceIdx, destIdx);
}

export function endRound(partyCode: string) {
	socket.emit('endRound', partyCode);
}

export function discardCard(partyCode: string, cardID: number) {
	socket.emit('discardCard', partyCode, cardID);
}

export function rebootHand(partyCode: string) {
	socket.emit('rebootHand', partyCode);
}

export function endGameWithHaiku(partyCode: string) {
	socket.emit('endGameWithHaiku', partyCode);
}

// Host only, once the game is over: start a new game with the same party and house rules.
// The server calls `onRefused` with the reason when no new game starts.
export function restartGame(partyCode: string, onRefused: (message: string) => void) {
	socket.emit('restartGame', partyCode, onRefused);
}

export function onCardDiscarded(callback: (data: { playerName: string; cardText: string }) => void) {
	socket.on('cardDiscarded', callback);
}

export function offCardDiscarded() {
	socket.off('cardDiscarded');
}

// Community Voting API

/**
 * Fetch community cards with voting data
 * @param options - Filter and pagination options
 * @returns Promise with cards and metadata
 */
export async function getCommunityCards(options: {
	type?: CardTypeFilter;
	sort?: SortOption;
	limit?: number;
	offset?: number;
}): Promise<CommunityCardsResponse> {
	const params = new URLSearchParams();
	if (options.type) params.append('type', options.type);
	if (options.sort) params.append('sort', options.sort);
	if (options.limit) params.append('limit', options.limit.toString());
	if (options.offset) params.append('offset', options.offset.toString());

	const response = await fetch(`${SERVER_URL}/api/cards/community?${params.toString()}`, {
		credentials: 'include',
		headers: {
			'Accept': 'application/json'
		}
	});

	if (!response.ok) {
		throw new Error('Failed to fetch community cards');
	}

	return response.json();
}

/**
 * Ask the server for a new party code (it reserves the code until someone joins)
 */
export async function createParty(): Promise<string> {
	const response = await fetch(`${SERVER_URL}/api/party`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Accept': 'application/json' }
	});
	if (!response.ok) {
		throw new Error('Failed to create a party');
	}
	const { partyCode } = await response.json();
	return partyCode;
}

/**
 * How many approved player cards the Community pack would deal right now
 */
export async function getCommunityPackCount(): Promise<{ answers: number; prompts: number }> {
	const response = await fetch(`${SERVER_URL}/api/cards/community/count`, {
		credentials: 'include',
		headers: { 'Accept': 'application/json' }
	});
	if (!response.ok) {
		throw new Error('Failed to count community cards');
	}
	return response.json();
}

/**
 * Cast a vote on a card
 * @param cardId - Card ID to vote on
 * @param voteType - Type of vote ('up', 'down', 'duplicate')
 * @returns Promise with updated vote stats
 */
export async function castVote(cardId: number, voteType: VoteType): Promise<VoteStats> {
	const response = await fetch(`${SERVER_URL}/api/cards/${cardId}/vote`, {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			'Accept': 'application/json'
		},
		body: JSON.stringify({ voteType })
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.message || 'Failed to cast vote');
	}

	const data = await response.json();
	return data.votes;
}

/**
 * Remove your vote from a card
 * @param cardId - Card ID to remove vote from
 * @returns Promise with updated vote stats
 */
export async function removeVote(cardId: number): Promise<VoteStats> {
	const response = await fetch(`${SERVER_URL}/api/cards/${cardId}/vote`, {
		method: 'DELETE',
		credentials: 'include',
		headers: {
			'Accept': 'application/json'
		}
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.message || 'Failed to remove vote');
	}

	const data = await response.json();
	return data.votes;
}

/**
 * Check if you've voted on a card
 * @param cardId - Card ID to check
 * @returns Promise with user vote status
 */
export async function getUserVote(cardId: number): Promise<UserVote> {
	const response = await fetch(`${SERVER_URL}/api/cards/${cardId}/my-vote`, {
		credentials: 'include',
		headers: {
			'Accept': 'application/json'
		}
	});

	if (!response.ok) {
		throw new Error('Failed to get user vote');
	}

	return response.json();
}

/**
 * Subscribe to real-time vote updates
 * @param callback - Function called when vote is updated
 */
export function onVoteUpdated(callback: (data: { cardId: number; votes: VoteStats }) => void) {
	socket.on('voteUpdated', callback);
}

/**
 * Unsubscribe from vote updates
 */
export function offVoteUpdated() {
	socket.off('voteUpdated');
}

/**
 * Subscribe to new card submissions
 * @param callback - Function called when new card submitted
 */
export function onCardSubmitted(callback: (data: { cardId: number }) => void) {
	socket.on('cardSubmitted', callback);
}

/**
 * Unsubscribe from card submission updates
 */
export function offCardSubmitted() {
	socket.off('cardSubmitted');
}

// Moderator API

/**
 * Promote current user to moderator role
 * @param adminKey - Admin key for authentication
 * @returns Promise with promotion result
 */
export async function promoteToModerator(adminKey: string): Promise<{ success: boolean; message: string }> {
	const response = await fetch(`${SERVER_URL}/api/cards/auth/promote`, {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			'Accept': 'application/json'
		},
		body: JSON.stringify({ adminKey })
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.error || 'Failed to promote to moderator');
	}

	return response.json();
}

/**
 * Get moderation statistics
 * @returns Promise with moderator stats
 */
export async function getModeratorStats(): Promise<ModeratorStats> {
	const response = await fetch(`${SERVER_URL}/api/cards/moderator/stats`, {
		credentials: 'include',
		headers: {
			'Accept': 'application/json'
		}
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.error || 'Failed to fetch moderator stats');
	}

	const data = await response.json();
	return data.stats; // Unwrap stats from { success: true, stats: {...} }
}

/**
 * Batch approve cards
 * @param cardIds - Array of card IDs to approve
 * @returns Promise with batch operation result
 */
export async function batchApproveCards(cardIds: number[]): Promise<BatchApproveResult> {
	const response = await fetch(`${SERVER_URL}/api/cards/moderator/batch-approve`, {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			'Accept': 'application/json'
		},
		body: JSON.stringify({ cardIds })
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.error || 'Failed to approve cards');
	}

	return response.json();
}

/**
 * Batch reject cards
 * @param cardIds - Array of card IDs to reject
 * @param reason - Rejection reason
 * @param customReason - Optional custom reason text
 * @returns Promise with batch operation result
 */
export async function batchRejectCards(
	cardIds: number[],
	reason: RejectionReason,
	customReason?: string
): Promise<BatchRejectResult> {
	const response = await fetch(`${SERVER_URL}/api/cards/moderator/batch-reject`, {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			'Accept': 'application/json'
		},
		body: JSON.stringify({ cardIds, reason, customReason })
	});

	if (!response.ok) {
		const error = await response.json();
		throw new Error(error.error || 'Failed to reject cards');
	}

	return response.json();
}

/**
 * Subscribe to card moderation events (approval/rejection)
 * @param callback - Function called when cards are moderated
 */
export function onCardModerated(callback: (data: { cardIds: number[]; status: 'approved' | 'rejected' }) => void) {
	socket.on('cardModerated', callback);
}

/**
 * Unsubscribe from card moderation events
 */
export function offCardModerated() {
	socket.off('cardModerated');
}

// Player-made decks

// The server's reason when it gives one; its messages are written for players.
const deckRequest = async <T>(path: string, body?: object): Promise<T> => {
	const response = await fetch(`${SERVER_URL}/api/decks${path}`, {
		method: body ? 'POST' : 'GET',
		credentials: 'include',
		headers: { 'Accept': 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
		body: body && JSON.stringify(body)
	}).catch(() => { throw new Error('Couldn\'t reach the server. Check your connection and try again.'); });
	const data = await response.json().catch(() => null);
	if (!response.ok || !data) throw new Error(data?.error || 'Something went wrong. Try again.');
	return data;
};

export const getDeck = (id: string) => deckRequest<Deck>(`/${encodeURIComponent(id)}`);

// The only reply that carries the edit key.
export const createDeck = (deck: DeckInput) => deckRequest<{ id: string; editKey: string }>('/', { ...deck });

export const updateDeck = (id: string, editKey: string, deck: DeckInput) =>
	deckRequest<{ success: boolean }>(`/${encodeURIComponent(id)}`, { ...deck, editKey });

export const deleteDeck = (id: string, editKey: string) =>
	deckRequest<{ success: boolean }>(`/${encodeURIComponent(id)}/delete`, { editKey });

export const reportDeck = (id: string, reason: DeckReportReason, details: string) =>
	deckRequest<{ success: boolean }>(`/${encodeURIComponent(id)}/report`, { reason, details });

// Moderators only
export const getReportedDecks = async () => (await deckRequest<{ decks: ReportedDeck[] }>('/reported')).decks;

// 'remove' takes the deck down; 'dismiss' clears its reports and keeps it.
export const moderateDeck = (id: string, action: 'remove' | 'dismiss') =>
	deckRequest<{ success: boolean }>(`/${encodeURIComponent(id)}/moderate`, { action });
