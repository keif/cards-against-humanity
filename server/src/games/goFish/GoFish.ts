import shuffle from 'lodash/shuffle';
import TurnGame from '@/models/TurnGame';
import { CallbackType } from '@/models/types';
import { PlayingCard } from '../cards';
import { addSeat, applyAsk, checkAsk, deal, endTurn, finish, FishEvent, FishRound, MAX_PLAYERS, Rank, removeSeat } from './rules';

// What one player is sent. Built field by field in getState, so other hands, the cards in the
// pond, what anyone else drew and session IDs stay private.
export interface FishState {
	gameNum: number;
	moveNum: number; // sent back with an ask, to show which state it was made on
	me: number; // pID
	hand: PlayingCard[]; // empty for someone waiting to be dealt in
	drew?: PlayingCard; // this player's latest draw, until they next ask or it leaves their hand
	players: { pID: number; name: string; cardCount: number; books: Rank[]; inRound: boolean }[]; // in turn order
	turn: number; // pID
	pondCount: number;
	log: FishEvent[]; // since this player's last turn began
	timeLeft: number; // seconds
	notice?: string;
	winners: number[] | null; // pIDs, set once the game is over
	hostName: string | null; // who can start a rematch
	isHost: boolean;
}

/** A party playing Go Fish, where one deal is the whole game. Turns are in TurnGame, the rules in rules.ts. */
class GoFish extends TurnGame<FishRound> {
	addNewPlayer(name: string, sessionID: string): boolean {
		const isNew = !this.players[sessionID];
		if (!super.addNewPlayer(name, sessionID)) return false;
		// Not through setRound: the current player can still ask what they were about to.
		if (isNew && this.round && !this.round.result) this.round = addSeat(this.round, this.players[sessionID].pID);
		return true;
	}

	// Returns why the ask was refused, or null once it's made.
	ask(sessionID: string, moveNum: unknown, sent: unknown): string | null {
		const refusal = this.moveRefusal(sessionID, moveNum);
		if (refusal) return refusal;
		const ask = checkAsk(this.round!, sent);
		if (typeof ask === 'string') return ask;
		this.notice = undefined;
		this.setRound(applyAsk(this.round!, ask));
		this.beginTurn();
		return null;
	}

	getState(sessionID: string, connectedSessionIDs?: Set<string>): FishState | null {
		const shared = this.turnState(sessionID, connectedSessionIDs);
		if (!shared) return null;
		const { me } = shared;
		const round = this.round!;
		const hand = round.hands[me] ?? [];
		return {
			...shared,
			hand,
			drew: hand.find(card => card === round.drawn[me]),
			players: this.bySeat().map(({ pID, name }) => ({
				pID, name, cardCount: round.hands[pID]?.length ?? 0, books: round.books[pID] ?? [], inRound: round.seats.includes(pID)
			})),
			pondCount: round.pond.length,
			log: this.logFor(round, me),
			winners: round.result?.winners ?? null,
		};
	}

	static fromSnapshot(snapshot: ReturnType<GoFish['toSnapshot']>, roundFinishedNotifier: CallbackType): GoFish {
		return new GoFish(snapshot.partyCode, roundFinishedNotifier, snapshot.gameConfig).restore(snapshot);
	}

	protected get maxPlayers(): number {
		return MAX_PLAYERS;
	}

	protected isGameOver(): boolean {
		return !!this.round?.result;
	}

	protected deal(seats: number[], first: number): FishRound {
		return deal(seats, first, shuffle);
	}

	protected endTurn(round: FishRound): FishRound {
		return endTurn(round);
	}

	protected finish(round: FishRound): FishRound {
		return finish(round);
	}

	protected removeSeat(round: FishRound, pID: number): FishRound {
		return removeSeat(round, pID, shuffle);
	}

	// Remembering who asked for what is the game, so older asks aren't shown. Someone waiting to
	// be dealt in sees the last lap.
	private logFor({ seats, turn, turnsPlayed, log }: FishRound, me: number): FishEvent[] {
		const turnsAgo = seats.includes(me) ? (seats.indexOf(turn) - seats.indexOf(me) + seats.length) % seats.length || seats.length : seats.length;
		return log.filter(event => event.turn >= turnsPlayed - turnsAgo);
	}
}

export default GoFish;
