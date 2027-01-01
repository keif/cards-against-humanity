import { CallbackType, GameConfig, PlayerInterface } from '@/models/types';
import { normalizeGameConfig } from '@/utils/gameConfig';

/**
 * What every game needs from a party, whatever its rules: who is seated, who hosts, who was
 * removed, and whether the host has started. The rules live in the subclasses (see Game).
 */
abstract class Party {
	gameConfig: GameConfig;
	lobbyNotice?: string; // shown in the lobby, e.g. who was removed
	partyCode: string;
	players: { [index: string]: any };
	roundFinishedNotifier: CallbackType;
	roundTimer: null | ReturnType<typeof setTimeout>; // cleared by schema when the party is dropped or saved
	started = false; // set when the host presses Start in the lobby (see startGameAsHost)
	// Who is still here: connected, or dropped within the grace period. Set by schema from the
	// server's presence tracker; without it (tests, scripts) nobody counts as gone.
	protected presentSessions?: () => Set<string>;
	// Seat numbers (pIDs) are never reused within a game: played cards point at their owner by pID.
	protected nextPID = 0;
	// Sessions the host removed. They can't rejoin for as long as the party exists.
	protected removedSessions = new Set<string>();
	// A removal left too few players to go on: no rounds until the host starts again from the lobby.
	protected waitingForPlayers = false;

	constructor(partyCode: string, roundFinishedNotifier: CallbackType | undefined, gameConfig: GameConfig) {
		this.partyCode = partyCode;
		this.gameConfig = normalizeGameConfig(gameConfig, partyCode);
		this.players = {};
		// Ensure roundFinishedNotifier is always a function
		this.roundFinishedNotifier = roundFinishedNotifier || ((success, message) => {
			console.warn(`Game ${partyCode}: roundFinishedNotifier not provided - ${success} | ${message}`);
		});
		this.roundTimer = null;

		this.getPlayer = this.getPlayer.bind(this);
		this.setRoundFinishedNotifier = this.setRoundFinishedNotifier.bind(this);
	}

	// Load whatever the game needs before anyone is seated.
	abstract initialize(): Promise<void>;
	// Returns whether the player is seated.
	abstract addNewPlayer(name: string, sessionID: string): boolean;
	// Returns why the removal was refused, or null once the player is out.
	abstract removePlayer(hostSessionID: string, pID: unknown, hostCandidates?: Set<string>): string | null;
	abstract restartGame(sessionID: string, cb: CallbackType, getConnectedSessionIDs?: () => Set<string>): Promise<void>;
	// Move on when someone the game is waiting for has gone.
	abstract checkPresence(present?: Set<string>): void;
	// The game's state as plain JSON, so a restart can bring it back.
	abstract toSnapshot(): object;

	/**
	 * Update the round finished notifier callback
	 * This is needed when Socket.IO clients reconnect or when the callback context changes
	 */
	setRoundFinishedNotifier(cb: CallbackType): void {
		this.roundFinishedNotifier = cb;
	}

	setPresenceProvider(presentSessions: () => Set<string>): void {
		this.presentSessions = presentSessions;
	}

	// return the player in the game, if exists, else return null
	getPlayer(sessionID: string): PlayerInterface | null {
		console.group(`getPlayer: sessionID: ${sessionID}`);
		console.log(this.players[sessionID] ? 'VALID player returned' : 'INVALID player - null return')
		console.groupEnd();
		return this.players[sessionID] ? this.players[sessionID] : null;
	}

	protected sessionWithPID(pID: unknown): string | undefined {
		return Object.keys(this.players).find(s => this.players[s].pID === pID);
	}

	// Why this player can't be removed, or null if they can.
	protected removalRefusal(hostSessionID: string, pID: unknown, gameOver: boolean, hostCandidates?: Set<string>): string | null {
		if (!this.getPlayer(hostSessionID) || this.getHostSessionID(hostCandidates) !== hostSessionID) {
			return 'Only the host can remove players. If the host just dropped out, try again in a few seconds.';
		}
		const sessionID = this.sessionWithPID(pID);
		if (!sessionID) return 'That player isn\'t in this party';
		if (sessionID === hostSessionID) return 'You can\'t remove yourself';
		// Scores decide who won, so taking a winner out would un-finish the game.
		if (gameOver) return 'The game is over. Start a new one before removing anyone.';
		return null;
	}

	wasRemoved(sessionID: string): boolean {
		return this.removedSessions.has(sessionID);
	}

	// The host pressed Start in the lobby, for the first time or after a removal sent everyone back.
	// Returns whether the game is on: a game can refuse when too few players are seated.
	start(): boolean {
		this.started = true;
		this.waitingForPlayers = false;
		this.lobbyNotice = undefined;
		return true;
	}

	/**
	 * The host is the first player to join. If they've left, the earliest-joined player still
	 * connected takes over, so a rematch never depends on someone who is gone.
	 * Without a connected list, the first player is the host.
	 */
	getHostSessionID(connectedSessionIDs?: Set<string>): string | null {
		const bySeat = Object.keys(this.players).sort((a, b) => this.players[a].pID - this.players[b].pID);
		return bySeat.find(s => !connectedSessionIDs || connectedSessionIDs.has(s)) ?? bySeat[0] ?? null;
	}
}

export default Party;
