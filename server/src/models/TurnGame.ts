import Party from '@/models/Party';
import { CallbackType } from '@/models/types';
import logger from '@/utils/logger';

export const TURN_SECONDS = 60;
export const MIN_PLAYERS = 2;
// The player acted on a state that has since changed (a double tap, or a slow connection). Their
// screen only needs to catch up, so this isn't worth an error message.
export const STALE_MOVE = 'The game has moved on';

// What this class needs to know about a round. Each game adds its own cards.
export interface TurnRound {
	seats: number[]; // pIDs in turn order
	turn: number; // pID
	result?: object; // set once the round is over
}

/**
 * A party playing a game where people take turns: seats, the turn clock, skipping players who have
 * gone, rematches and saving. The subclass deals and scores (see CrazyEights and GoFish).
 */
abstract class TurnGame<Round extends TurnRound> extends Party {
	round: Round | null = null; // null until the host starts
	gameNum = 1;
	moveNum = 0; // counts every change to a round, and never restarts
	private firstPID = -1; // who started the latest round
	protected notice?: string;
	private turnEndsAt = 0;

	protected abstract get maxPlayers(): number;
	protected abstract isGameOver(): boolean;
	protected abstract deal(seats: number[], first: number): Round;
	// End the current turn with nothing played.
	protected abstract endTurn(round: Round): Round;
	// End the round as it stands, because nobody who is here can play on.
	protected abstract finish(round: Round): Round;
	// Take a player out of a round that's still going.
	protected abstract removeSeat(round: Round, pID: number): Round;

	// Added to the lobby's message when a removal leaves too few players to carry on.
	protected get backToLobbyNote(): string {
		return '';
	}

	async initialize(): Promise<void> {}

	addNewPlayer(name: string, sessionID: string): boolean {
		if (this.wasRemoved(sessionID)) return false;
		if (this.players[sessionID]) return true;
		if (Object.keys(this.players).length >= this.maxPlayers) return false;
		this.players[sessionID] = { name, pID: this.nextPID++, score: 0 };
		this.lobbyNotice = undefined;
		return true;
	}

	start(): boolean {
		if (this.round) return true;
		if (Object.keys(this.players).length < MIN_PLAYERS) return false;
		super.start();
		this.dealRound();
		return true;
	}

	removePlayer(hostSessionID: string, pID: unknown, hostCandidates?: Set<string>): string | null {
		const refusal = this.removalRefusal(hostSessionID, pID, this.isGameOver(), hostCandidates);
		if (refusal) return refusal;
		const sessionID = this.sessionWithPID(pID)!;
		const player = this.players[sessionID];
		delete this.players[sessionID];
		this.removedSessions.add(sessionID);
		const playersLeft = Object.keys(this.players).length;
		logger.info('Player removed by host', { partyCode: this.partyCode, pID: player.pID, playersLeft });

		const notice = `${player.name} was removed by the host.`;
		if (!this.round) {
			this.lobbyNotice = notice;
		} else if (playersLeft < MIN_PLAYERS) {
			this.stopTimer();
			this.round = null;
			this.started = false;
			this.waitingForPlayers = true;
			this.lobbyNotice = `${notice} You need at least ${MIN_PLAYERS} players to carry on.${this.backToLobbyNote}`;
		} else {
			this.notice = undefined;
			if (!this.round.result) this.leaveRound(player.pID);
			this.notice = this.notice ? `${notice} ${this.notice}` : notice;
		}
		return null;
	}

	/**
	 * Play again: once the game is over, the host starts a new one. Scores reset, and players who
	 * have left are dropped; they can rejoin later.
	 */
	async restartGame(sessionID: string, cb: CallbackType, getConnectedSessionIDs?: () => Set<string>): Promise<void> {
		const connected = getConnectedSessionIDs?.();
		const staying = Object.keys(this.players).filter(s => !connected || connected.has(s));
		if (!this.players[sessionID]) return cb(false, 'Player not found');
		if (this.getHostSessionID(connected) !== sessionID) return cb(false, 'Only the host can start a new game');
		if (!this.isGameOver()) return cb(false, 'The game is still going');
		if (staying.length < MIN_PLAYERS) return cb(false, `A new game needs at least ${MIN_PLAYERS} players`);

		this.players = Object.fromEntries(staying.map(s => [s, { ...this.players[s], score: 0 }]));
		this.startNewGame();
		logger.info('Game restarted', { partyCode: this.partyCode, gameNum: this.gameNum });
		cb(true, 'New game started');
	}

	// Stop waiting for a player who has gone. Runs when a grace period ends.
	checkPresence(present: Set<string> | undefined = this.presentSessions?.()): void {
		if (!present || !this.round || this.round.result) return;
		if (this.roundTimer && this.isHere(this.round.turn, present)) return;
		const before = this.moveNum;
		const wasStopped = !this.roundTimer;
		this.beginTurn(present);
		if (this.moveNum !== before || (wasStopped && this.roundTimer)) this.roundFinishedNotifier(true, 'Turn moved on');
	}

	/**
	 * The game's state as plain JSON, so a restart (a deploy) can bring it back.
	 * A new field needs adding here, or in the subclass's version: each game's tests check for that.
	 */
	toSnapshot() {
		return {
			partyCode: this.partyCode,
			gameConfig: this.gameConfig,
			players: this.players,
			nextPID: this.nextPID,
			removedSessions: [...this.removedSessions],
			started: this.started,
			waitingForPlayers: this.waitingForPlayers,
			lobbyNotice: this.lobbyNotice,
			round: this.round,
			gameNum: this.gameNum,
			moveNum: this.moveNum,
			firstPID: this.firstPID,
			notice: this.notice,
		};
	}

	// A turn in progress gets a fresh countdown: its player was offline while the server restarted.
	protected restore(snapshot: ReturnType<this['toSnapshot']>): this {
		Object.assign(this, { ...snapshot, removedSessions: new Set(snapshot.removedSessions) });
		if (this.round) this.beginTurn();
		return this;
	}

	// Why this player can't move now, or null if they can.
	protected moveRefusal(sessionID: string, moveNum: unknown): string | null {
		if (!this.round || this.round.result || moveNum !== this.moveNum) return STALE_MOVE;
		return this.players[sessionID]?.pID === this.round.turn ? null : 'It isn\'t your turn';
	}

	// The part of a player's view that every game sends. Null if they have nothing to see yet.
	protected turnState(sessionID: string, connectedSessionIDs?: Set<string>) {
		const player = this.players[sessionID];
		if (!player || !this.round) return null;
		// Everyone had gone, so the clock stopped (see beginTurn). Someone is back.
		if (!this.round.result && !this.roundTimer) this.checkPresence();
		const host = this.getHostSessionID(connectedSessionIDs);
		return {
			gameNum: this.gameNum,
			moveNum: this.moveNum,
			me: player.pID as number,
			turn: this.round.turn,
			timeLeft: this.roundTimer ? Math.max(0, Math.ceil((this.turnEndsAt - Date.now()) / 1000)) : 0,
			notice: this.notice,
			hostName: host ? this.players[host].name as string : null,
			isHost: host === sessionID,
		};
	}

	protected bySeat(): { pID: number; name: string; score: number }[] {
		return Object.values(this.players).sort((a, b) => a.pID - b.pID);
	}

	protected startNewGame(): void {
		this.gameNum++;
		this.dealRound();
	}

	protected dealRound(present?: Set<string>): void {
		const seats = this.bySeat().map(player => player.pID);
		this.firstPID = seats.find(pID => pID > this.firstPID) ?? seats[0];
		this.notice = undefined;
		this.setRound(this.deal(seats, this.firstPID));
		this.beginTurn(present);
	}

	protected setRound(round: Round): void {
		this.round = round;
		this.moveNum++;
	}

	// The current player's time is up.
	protected timeOutTurn(): void {
		this.skipTurn('ran out of time.');
	}

	/**
	 * Start the clock on the current turn, first skipping players who have gone. If everyone has
	 * gone, leave the round as it is with the clock stopped: turnState carries on from there.
	 */
	protected beginTurn(present: Set<string> | undefined = this.presentSessions?.()): void {
		this.stopTimer();
		if (!this.round!.seats.some(pID => this.isHere(pID, present))) {
			// Only people waiting to be dealt in are left: don't keep them waiting for this round.
			if (!this.round!.result && this.bySeat().some(({ pID }) => this.isHere(pID, present))) this.dealRound(present);
			return;
		}
		const skipped = new Set<number>();
		while (!this.round!.result && !this.isHere(this.round!.turn, present)) {
			// Back to someone already skipped: everyone here was passed over (no cards, say), so
			// this would go round forever.
			if (skipped.has(this.round!.turn)) this.setRound(this.finish(this.round!));
			else {
				skipped.add(this.round!.turn);
				this.skipTurn('is away, so their turn was skipped.');
			}
		}
		if (this.round!.result) return;
		this.turnEndsAt = Date.now() + TURN_SECONDS * 1000;
		this.roundTimer = setTimeout(() => this.runOutOfTime(), TURN_SECONDS * 1000);
	}

	private isHere(pID: number, present?: Set<string>): boolean {
		return !present || present.has(this.sessionWithPID(pID)!);
	}

	private leaveRound(pID: number): void {
		const before = this.round!;
		const after = this.removeSeat(before, pID);
		if (after.seats.length < MIN_PLAYERS) {
			// Everyone else is waiting to be dealt in, so there's nobody to play this round against.
			this.dealRound();
			return;
		}
		this.setRound(after);
		if (after.result || after.turn !== before.turn) this.beginTurn();
	}

	private runOutOfTime(): void {
		this.notice = undefined;
		this.timeOutTurn();
		this.beginTurn();
		this.roundFinishedNotifier(true, 'Turn ran out of time');
	}

	private skipTurn(why: string): void {
		const name = this.players[this.sessionWithPID(this.round!.turn)!].name;
		this.notice = `${this.notice ? `${this.notice} ` : ''}${name} ${why}`;
		this.setRound(this.endTurn(this.round!));
	}

	private stopTimer(): void {
		clearTimeout(this.roundTimer ?? undefined);
		this.roundTimer = null;
	}
}

export default TurnGame;
