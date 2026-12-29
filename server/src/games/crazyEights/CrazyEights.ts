import shuffle from 'lodash/shuffle';
import TurnGame, { STALE_MOVE } from '@/models/TurnGame';
import { CallbackType } from '@/models/types';
import { PlayingCard, Suit } from '../cards';
import { applyMove, checkMove, deal, EightsRound, endTurn, legalMoves, lowestHandWins, MAX_PLAYERS, removeSeat } from './rules';

export { STALE_MOVE, TURN_SECONDS } from '@/models/TurnGame';
export const WINNING_SCORE = 100;

// What one player is sent. Built field by field in getState, so other hands, the cards in the
// draw pile and session IDs stay private.
export interface EightsState {
	gameNum: number;
	roundNum: number;
	moveNum: number; // sent back with a move or a next round, to show which state it was made on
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

/** A party playing Crazy Eights: rounds and scores. Turns are in TurnGame, the rules in rules.ts. */
class CrazyEights extends TurnGame<EightsRound> {
	roundNum = 0;

	// Returns why the move was refused, or null once it's made.
	move(sessionID: string, moveNum: unknown, sent: unknown): string | null {
		const refusal = this.moveRefusal(sessionID, moveNum);
		if (refusal) return refusal;
		const move = checkMove(this.round!, sent);
		if (typeof move === 'string') return move;
		this.notice = undefined;
		this.setRound(applyMove(this.round!, move, shuffle));
		if (move.type !== 'draw') this.beginTurn();
		return null;
	}

	// Any player can deal the next round. Returns why not, or null once it's dealt.
	nextRound(sessionID: string, moveNum: unknown): string | null {
		if (!this.players[sessionID]) return 'You are not a player in this game';
		if (!this.round?.result || moveNum !== this.moveNum) return STALE_MOVE;
		if (this.isGameOver()) return 'The game is over';
		this.dealRound();
		return null;
	}

	getState(sessionID: string, connectedSessionIDs?: Set<string>): EightsState | null {
		const shared = this.turnState(sessionID, connectedSessionIDs);
		if (!shared) return null;
		const round = this.round!;
		return {
			...shared,
			roundNum: this.roundNum,
			hand: round.hands[shared.me] ?? [],
			players: this.bySeat().map(({ pID, name, score }) => ({
				pID, name, score, cardCount: round.hands[pID]?.length ?? 0, inRound: round.seats.includes(pID)
			})),
			topCard: round.top,
			suit: round.suit,
			legal: round.turn === shared.me ? legalMoves(round) : { cards: [], draw: false, pass: false },
			drawPileCount: round.drawPile.length,
			result: round.result ?? null,
			gameWinner: this.gameWinner()?.pID ?? null,
			winningScore: WINNING_SCORE,
		};
	}

	toSnapshot() {
		return { ...super.toSnapshot(), roundNum: this.roundNum };
	}

	static fromSnapshot(snapshot: Snapshot, roundFinishedNotifier: CallbackType): CrazyEights {
		return new CrazyEights(snapshot.partyCode, roundFinishedNotifier, snapshot.gameConfig).restore(snapshot);
	}

	protected get maxPlayers(): number {
		return MAX_PLAYERS;
	}

	protected get backToLobbyNote(): string {
		return ' Scores are saved.';
	}

	protected isGameOver(): boolean {
		return !!this.gameWinner();
	}

	protected deal(seats: number[], first: number): EightsRound {
		return deal(seats, first, shuffle);
	}

	protected endTurn(round: EightsRound): EightsRound {
		return endTurn(round);
	}

	protected finish(round: EightsRound): EightsRound {
		return lowestHandWins(round);
	}

	protected removeSeat(round: EightsRound, pID: number): EightsRound {
		return removeSeat(round, pID);
	}

	protected startNewGame(): void {
		this.roundNum = 0;
		super.startNewGame();
	}

	protected dealRound(present?: Set<string>): void {
		this.roundNum++;
		super.dealRound(present);
	}

	protected setRound(round: EightsRound): void {
		super.setRound(round);
		if (!round.result) return;
		const winner = this.bySeat().find(player => player.pID === round.result?.winner);
		if (winner) winner.score += round.result.points;
	}

	// Whoever runs out of time draws a card first, if they can.
	protected timeOutTurn(): void {
		if (legalMoves(this.round!).draw) this.setRound(applyMove(this.round!, { type: 'draw' }, shuffle));
		super.timeOutTurn();
	}

	// Only a round's winner scores, so two players can't reach the winning score together.
	private gameWinner() {
		return this.bySeat().find(player => player.score >= WINNING_SCORE);
	}
}

export default CrazyEights;
