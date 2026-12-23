import {Card} from "@/data/types";

export type CallbackType = (success: boolean, message: string) => void;

// Game Configuration Types
export interface GameConfig {
	winningScore: number; // Points needed to win (default: 10)
	handSize: number; // Cards per player (default: 10)
	roundTimer?: number | null; // seconds; null = no timer; undefined = server default (60s)
	packs?: string[]; // Card packs dealt; Base is always included, unless deckOnly (see normalizePacks)
	deckID?: string; // A player-made deck to deal as well (see DeckService)
	deckOnly?: boolean; // Deal only that deck, with no packs
	enabledRules: {
		rebootingTheUniverse: boolean; // Discard hand and draw new cards
		packingHeat: boolean; // Draw extra card before multi-choice cards
		happyEnding: boolean; // End game with "Make a Haiku" card
		neverHaveIEver: boolean; // Discard cards you don't understand
		godIsDead: boolean; // Play without Card Czar
		survivalOfTheFittest: boolean; // First player submits wins
		seriousBusiness: boolean; // Judge ranks the top three answers for 3, 2 and 1 points
	};
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
	winningScore: 10,
	handSize: 10,
	roundTimer: undefined,
	enabledRules: {
		rebootingTheUniverse: false,
		packingHeat: false,
		happyEnding: false,
		neverHaveIEver: false,
		godIsDead: false,
		survivalOfTheFittest: false,
		seriousBusiness: false,
	},
};

export interface GameInterface {
    ACardDeck: Card[];
    active: boolean;
    addNewPlayer: (name: string, sessionID: string) => boolean;
    discardCard: (sessionID: string, cardID: number, cb: CallbackType) => void;
    endGameWithHaiku: (sessionID: string, cb: CallbackType) => void;
    endRound: (cb: CallbackType) => void;
    gameConfig: GameConfig;
    gameNum: number;
    gameStartDate: Date;
    getLatestRound: () => RoundInterface | null;
    getPlayer: (sessionID: string) => PlayerInterface | null;
    getPlayerRoundState: (sessionID: string, connectedSessionIDs?: Set<string>) => PlayerRoundState | null;
    removePlayer: (hostSessionID: string, pID: unknown, hostCandidates?: Set<string>) => string | null;
    restartGame: (sessionID: string, cb: CallbackType, getConnectedSessionIDs?: () => Set<string>) => Promise<void>;
    judgeSelectCard: (sessionID: string, cardID: number, cb: CallbackType) => void;
    judgeRankCards: (sessionID: string, cardIDs: unknown, cb: CallbackType) => void;
    partyCode: string;
    playCard: (cardIDs: number | number[], sessionID: string, cb: CallbackType) => void;
    players: { [index: string]: any };
    QCardDeck: Card[];
    rebootHand: (sessionID: string, cb: CallbackType) => void;
    roundLength: number | null;
    roundFinishedNotifier: CallbackType;
    rounds: RoundInterface[];
    roundsIdle: number; // if at least |this.players.length.length| roundsIdle, then game state is inactive
    roundTimer: null | ReturnType<typeof setTimeout>;
    setRoundFinishedNotifier: (cb: CallbackType) => void;
    shuffleCard: (sessionID: string, sourceIdx: number, destIdx: number, cb: CallbackType) => void;
}

export interface LobbyInterface {
    exists: boolean; // false for a code the server never handed out (or that lapsed unjoined)
    players: string[];
    playerIDs: number[]; // each player's pID, in the same order as players
    currentPlayer: PlayerInterface | null;
    started: boolean; // the host has pressed Start
    hostName: string | null; // who can start the game (see Game.getHostSessionID)
    isHost: boolean; // whether the requesting player is that host
    notice?: string; // e.g. who was removed
    removed?: boolean; // the host removed the requesting player from this party
    deck?: { id: string; title: string; only: boolean }; // the player-made deck in play
}

export interface RoundInterface {
    active?: boolean;
    cards?: Card[];
    currentPlayerName?: string;
    currentPlayerID?: number;
    gameConfig?: GameConfig;
    gameStartDate?: Date;
    otherPlayerCards: Card[] | undefined;
    partyCode?: string;
    playerChoice?: Card | null;
    players?: { [key: string]: PlayerInterface };
    QCard?: Card;
    QCardDeck?: Card[];
    roundEndTime?: Date;
    roundFinishedNotifier?: () => void;
    roundJudge: Pick<PlayerInterface, 'name' | 'pID'> | null | undefined;
    roundLength?: number;
    roundNum?: number;
    roundRole?: string;
    rounds?: RoundInterface[];
    roundsIdle?: number;
    roundStartTime?: Date;
    judgingStartTime?: Date; // when the judge started picking; drives the judging countdown
    roundState?: string;
    roundTimer?: number;
    timeLeft?: number;
    votes?: { [sessionID: string]: number }; // God is Dead: map of sessionID -> cardID votes
    notice?: string; // shown with this round, e.g. why the last one was skipped
    eliminationVotes?: { [sessionID: string]: number }; // Survival of the Fittest: votes to eliminate
    eliminatedCards?: number[]; // Survival of the Fittest: eliminated card IDs
    eliminationRound?: number; // Survival of the Fittest: current elimination round number
    rankings?: RoundRanking[]; // Serious Business: the judge's ranking, best first
    winner?: string;
    winningCard?: Card | null;
    winningCards?: Card[] | null; // All cards from winning player (for multi-card submissions)
    gameWinners?: string[] | null; // Set once the game is over: everyone tied for the top score
    gameNum?: number; // Which game this party is on; a rematch restarts round numbers at 1
    hostName?: string; // Who can start a rematch
    isHost?: boolean;
    playerScores?: Array<{ name: string; score: number; pID: number }>;
}

// A round as one player is sent it. Before judging, answers are blank cards that only show how many are in.
export interface PlayerRoundState extends Omit<RoundInterface, 'otherPlayerCards'> {
    otherPlayerCards: Partial<Card>[] | undefined;
}

// What a shared screen (the TV view) is sent: the table everyone can see, never a hand. Built
// field by field in Game.getPublicRoundState, so a field added to rounds later stays private.
export interface PublicRoundState {
    roundState: string | undefined; // player-selecting, judge-selecting, elimination-voting or viewing-winner
    roundNum: number | undefined;
    gameNum: number;
    QCard: Card | undefined;
    judgeName: string | null; // null in the judge-less modes
    answers: Partial<Card>[]; // blank until judging starts, as players see them (see answersAsShown)
    answersExpected: number; // how many players are playing into this round
    timeLeft: number;
    enabledRules: GameConfig['enabledRules'];
    winningScore: number;
    notice?: string;
    eliminatedCards?: number[];
    eliminationRound?: number;
    rankings?: RoundRanking[];
    winner?: string;
    winningCards?: Card[] | null;
    gameWinners: string[] | null;
    hostName: string | null;
    playerScores: Array<{ name: string; score: number; pID: number }>;
}

export interface PublicGameState {
    exists: boolean;
    players: string[];
    hostName: string | null;
    started: boolean;
    notice?: string;
    deckTitle?: string;
    round: PublicRoundState | null; // null in the lobby, or while too few players are left to play
}

// Serious Business: one ranked answer (a player's card, or both cards on a Pick 2) and its points.
export interface RoundRanking {
    name: string;
    points: number;
    cards: Card[];
}

export interface PlayerInterface {
    cards: Card[];
    name: string;
    pID: number;
    roundState: string;
    score: number; // points: 1 per win, or 3/2/1 under Serious Business; Rebooting spends 1
    type: string;
}
