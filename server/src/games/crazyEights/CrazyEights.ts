import shuffle from 'lodash/shuffle';
import Party from '@/models/Party';
import { CallbackType } from '@/models/types';
import logger from '@/utils/logger';
import { applyMove, checkMove, deal, EightsRound, endTurn, legalMoves, MAX_PLAYERS, MIN_PLAYERS, PlayingCard, removeSeat, Suit } from './rules';

export const TURN_SECONDS = 60;
export const WINNING_SCORE = 100;
// The player acted on a state that has since changed (a double tap, or a slow connection). Their
// screen only needs to catch up, so this isn't worth an error message.
export const STALE_MOVE = 'The game has moved on';

// What one player is sent. Built field by field in getState, so other hands, the cards in the
// draw pile and session IDs stay private.
export interface EightsState {
	gameNum: number;
	roundNum: number;
	moveNum: number; // sent back with a move, to show which state it was made on
	me: number; // pID
	hand: PlayingCard[]; // empty for someone waiting to be dealt in
	players: { pID: number; name: string; score: number; cardCount: number; inRound: boolean }[]; // in turn order
	topCard: PlayingCard;
	suit: Suit; // the suit to match
	turn: number; // pID
	legal: ReturnType<typeof legalMoves>; // what this player may do now
	drawPileCount: number;
	timeLeft: number; // seconds
	notice?: string;
	result: { winner: number | null; points: number } | null; // set once the round is over
	gameWinner: number | null; // pID, set once the game is over
	winningScore: number;
	hostName: string | null; // who can start a rematch
	isHost: boolean;
}

type Snapshot = ReturnType<CrazyEights['toSnapshot']>;

/** A party playing Crazy Eights: scores, turns and the clock. The rules are in rules.ts. */
class CrazyEights extends Party {
	round: EightsRound | null = null; // null until the host starts
	roundNum = 0;
	gameNum = 1;
	moveNum = 0; // counts every change to a round, and never restarts
	private firstPID = -1; // who started the latest round
	private notice?: string;
	private turnEndsAt = 0;

	async initialize(): Promise<void> {}

	addNewPlayer(name: string, sessionID: string): boolean {
		if (this.wasRemoved(sessionID)) return false;
		if (this.players[sessionID]) return true;
		if (Object.keys(this.players).length >= MAX_PLAYERS) return false;
		this.players[sessionID] = { name, pID: this.nextPID++, score: 0 };
		this.lobbyNotice = undefined;
		return true;
	}

	start(): void {
		if (this.round) return;
		if (Object.keys(this.players).length < MIN_PLAYERS) {
			this.lobbyNotice = `Crazy Eights needs at least ${MIN_PLAYERS} players.`;
			return;
		}
		super.start();
		this.dealRound();
	}

	// Returns why the move was refused, or null once it's made.
	move(sessionID: string, moveNum: unknown, sent: unknown): string | null {
		if (!this.round || this.round.result || moveNum !== this.moveNum) return STALE_MOVE;
		if (this.players[sessionID]?.pID !== this.round.turn) return 'It isn\'t your turn';
		const move = checkMove(this.round, sent);
		if (typeof move === 'string') return move;
		this.notice = undefined;
		this.setRound(applyMove(this.round, move, shuffle));
		if (move.type !== 'draw') this.beginTurn();
		return null;
	}

	// Any player can deal the next round. Returns why not, or null once it's dealt.
	nextRound(sessionID: string, roundNum: unknown): string | null {
		if (!this.players[sessionID]) return 'You are not a player in this game';
		if (!this.round?.result || roundNum !== this.roundNum) return STALE_MOVE;
		if (this.gameWinner()) return 'The game is over';
		this.dealRound();
		return null;
	}

	getState(sessionID: string, connectedSessionIDs?: Set<string>): EightsState | null {
		const player = this.players[sessionID];
		if (!player || !this.round) return null;
		// Everyone had gone, so the clock stopped (see beginTurn). Someone is back.
		if (!this.round.result && !this.roundTimer) this.checkPresence();
		const { round } = this;
		const host = this.getHostSessionID(connectedSessionIDs);
		return {
			gameNum: this.gameNum,
			roundNum: this.roundNum,
			moveNum: this.moveNum,
			me: player.pID,
			hand: round.hands[player.pID] ?? [],
			players: this.bySeat().map(({ pID, name, score }) => ({
				pID, name, score, cardCount: round.hands[pID]?.length ?? 0, inRound: round.seats.includes(pID)
			})),
			topCard: round.top,
			suit: round.suit,
			turn: round.turn,
			legal: round.turn === player.pID ? legalMoves(round) : { cards: [], draw: false, pass: false },
			drawPileCount: round.drawPile.length,
			timeLeft: this.roundTimer ? Math.max(0, Math.ceil((this.turnEndsAt - Date.now()) / 1000)) : 0,
			notice: this.notice,
			result: round.result ?? null,
			gameWinner: this.gameWinner()?.pID ?? null,
			winningScore: WINNING_SCORE,
			hostName: host ? this.players[host].name : null,
			isHost: host === sessionID,
		};
	}

	removePlayer(hostSessionID: string, pID: unknown, hostCandidates?: Set<string>): string | null {
		const refusal = this.removalRefusal(hostSessionID, pID, !!this.gameWinner(), hostCandidates);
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
			this.lobbyNotice = `${notice} You need at least ${MIN_PLAYERS} players to carry on. Scores are saved.`;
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
		if (!this.gameWinner()) return cb(false, 'The game is still going');
		if (staying.length < MIN_PLAYERS) return cb(false, `A new game needs at least ${MIN_PLAYERS} players`);

		this.players = Object.fromEntries(staying.map(s => [s, { ...this.players[s], score: 0 }]));
		this.gameNum++;
		this.roundNum = 0;
		this.dealRound();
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
	 * The game's state as plain JSON, so a restart (a deploy) can bring it back with fromSnapshot.
	 * A new field needs adding here too: CrazyEights.test.ts checks for that.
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
			roundNum: this.roundNum,
			gameNum: this.gameNum,
			moveNum: this.moveNum,
			firstPID: this.firstPID,
			notice: this.notice,
		};
	}

	// A turn in progress gets a fresh countdown: its player was offline while the server restarted.
	static fromSnapshot(snapshot: Snapshot, roundFinishedNotifier: CallbackType): CrazyEights {
		const party = new CrazyEights(snapshot.partyCode, roundFinishedNotifier, snapshot.gameConfig);
		Object.assign(party, { ...snapshot, removedSessions: new Set(snapshot.removedSessions) });
		if (party.round) party.beginTurn();
		return party;
	}

	private bySeat(): { pID: number; name: string; score: number }[] {
		return Object.values(this.players).sort((a, b) => a.pID - b.pID);
	}

	// Only a round's winner scores, so two players can't reach the winning score together.
	private gameWinner() {
		return this.bySeat().find(player => player.score >= WINNING_SCORE);
	}

	private isHere(pID: number, present?: Set<string>): boolean {
		return !present || present.has(this.sessionWithPID(pID)!);
	}

	private dealRound(present?: Set<string>): void {
		const seats = this.bySeat().map(player => player.pID);
		this.firstPID = seats.find(pID => pID > this.firstPID) ?? seats[0];
		this.roundNum++;
		this.notice = undefined;
		this.setRound(deal(seats, this.firstPID, shuffle));
		this.beginTurn(present);
	}

	private setRound(round: EightsRound): void {
		this.round = round;
		this.moveNum++;
		if (!round.result) return;
		const winner = this.bySeat().find(player => player.pID === round.result?.winner);
		if (winner) winner.score += round.result.points;
	}

	private leaveRound(pID: number): void {
		const before = this.round!;
		const after = removeSeat(before, pID);
		if (after.seats.length < MIN_PLAYERS) {
			// Everyone else is waiting to be dealt in, so there's nobody to play this round against.
			this.dealRound();
			return;
		}
		this.setRound(after);
		if (after.turn !== before.turn) this.beginTurn();
	}

	/**
	 * Start the clock on the current turn, first skipping players who have gone. If everyone has
	 * gone, leave the round as it is with the clock stopped: getState carries on from there.
	 */
	private beginTurn(present: Set<string> | undefined = this.presentSessions?.()): void {
		this.stopTimer();
		if (!this.round!.seats.some(pID => this.isHere(pID, present))) {
			// Only people waiting to be dealt in are left: don't keep them waiting for this round.
			if (!this.round!.result && this.bySeat().some(({ pID }) => this.isHere(pID, present))) this.dealRound(present);
			return;
		}
		while (!this.round!.result && !this.isHere(this.round!.turn, present)) this.skipTurn('is away, so their turn was skipped.');
		if (this.round!.result) return;
		this.turnEndsAt = Date.now() + TURN_SECONDS * 1000;
		this.roundTimer = setTimeout(() => this.runOutOfTime(), TURN_SECONDS * 1000);
	}

	private runOutOfTime(): void {
		this.notice = undefined;
		if (legalMoves(this.round!).draw) this.setRound(applyMove(this.round!, { type: 'draw' }, shuffle));
		this.skipTurn('ran out of time.');
		this.beginTurn();
		this.roundFinishedNotifier(true, 'Turn ran out of time');
	}

	private skipTurn(why: string): void {
		const name = this.players[this.sessionWithPID(this.round!.turn)!].name;
		this.notice = `${this.notice ? `${this.notice} ` : ''}${name} ${why}`;
		this.setRound(endTurn(this.round!));
	}

	private stopTimer(): void {
		clearTimeout(this.roundTimer ?? undefined);
		this.roundTimer = null;
	}
}

export default CrazyEights;
