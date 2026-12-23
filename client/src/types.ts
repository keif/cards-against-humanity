export type CallbackType = (message: string) => void;

export const ItemTypes = {
	CARD: 'card',
}

// Drag and Drop Types
export interface DraggedCard {
	id: number;
	type?: string;
}

// API Response Types
export interface LobbyStateResponse {
	currentPlayer: {
		name: string;
		pID: number;
	} | null;
	players: string[];
	playerIDs?: number[]; // each player's pID, in the same order as players
	exists?: boolean; // false when no party has this code
	started?: boolean; // the host has pressed Start
	hostName?: string | null; // who can start the game
	isHost?: boolean; // whether this player is that host
	notice?: string; // e.g. who was removed
	removed?: boolean; // the host removed this player from the party
	deck?: PartyDeck; // the player-made deck in play
}

// Player-made decks
// What the TV view is sent (the server's PublicGameState): the table everyone can see, never a hand.
export interface PublicCard {
	id?: number;
	text?: string;
	numAnswers?: number;
	expansion?: string;
	owner?: { name?: string; pID: number };
}

export interface PublicRoundState {
	roundState?: string;
	roundNum?: number;
	gameNum: number;
	QCard?: PublicCard;
	judgeName: string | null; // null in the judge-less modes
	answers: PublicCard[]; // one blank per player until judging starts
	answersExpected: number;
	timeLeft: number;
	enabledRules: GameConfig['enabledRules'];
	winningScore: number;
	notice?: string;
	eliminatedCards?: number[];
	eliminationRound?: number;
	rankings?: { name: string; points: number; cards: PublicCard[] }[];
	winner?: string;
	winningCards?: PublicCard[] | null;
	gameWinners: string[] | null;
	hostName: string | null;
	playerScores: { name: string; score: number; pID: number }[];
}

export interface PublicGameState {
	exists: boolean;
	players: string[];
	hostName: string | null;
	started: boolean;
	notice?: string;
	deckTitle?: string;
	round: PublicRoundState | null; // null in the lobby
}

export interface PartyDeck {
	id: string;
	title: string;
	only: boolean; // dealt on its own, without the base game
}

export interface DeckInput {
	title: string;
	prompts: string[]; // each blank is an underscore
	answers: string[];
}

// Text is as the maker typed it, not HTML: see cardHtml in utils/deck.ts.
export interface Deck extends DeckInput {
	id: string;
	createdAt: string;
	updatedAt: string;
}

// The server rejects any reason missing from REPORT_REASONS in server/src/utils/deckInput.ts
export type DeckReportReason = 'illegal' | 'personal_info' | 'copyright' | 'harassment' | 'other';

export const DECK_REPORT_REASONS: Record<DeckReportReason, string> = {
	illegal: 'Illegal content',
	personal_info: 'Someone\'s personal information',
	harassment: 'Harassment of a real person',
	copyright: 'Copied without permission',
	other: 'Something else',
};

export interface ReportedDeck {
	deck: Deck;
	reportCount: number;
	reports: { reason: DeckReportReason; details: string; at: string }[]; // newest first, only the latest few
}

export interface PlayerInfo {
	name: string;
	pID: number;
}

// Community Voting Types
export type VoteType = 'up' | 'down' | 'duplicate';
export type SortOption = 'newest' | 'oldest' | 'upvoted' | 'controversial';
export type CardTypeFilter = 'all' | 'A' | 'Q';

export interface VoteStats {
	upvotes: number;
	downvotes: number;
	duplicateFlags: number;
	netScore: number;
}

export interface UserVote {
	voted: boolean;
	voteType?: VoteType;
}

export interface PendingCard {
	id: number;
	text: string;
	cardType: 'A' | 'Q';
	createdAt: string;
	votes?: VoteStats;
}

export interface CommunityCardsResponse {
	cards: PendingCard[];
	total: number;
	hasMore: boolean;
}

// Moderator Types
export interface ModeratorStats {
	pending: {
		total: number;
		answerCards: number;
		questionCards: number;
	};
	approved: {
		total: number;
		answerCards: number;
		questionCards: number;
	};
	totalSubmissions: number;
	approvalRate: number;
}

export interface BatchApproveResult {
	success: boolean;
	approved: number;
	failed: number;
}

export interface BatchRejectResult {
	success: boolean;
	rejected: number;
	failed: number;
}

// The server rejects any value missing from RejectionReason in server/src/types/moderation.ts
export type RejectionReason = 'offensive' | 'duplicate' | 'poor_grammar' | 'custom';

// Game Configuration Types
export interface GameConfig {
	winningScore: number; // Points needed to win (default: 10)
	handSize: number; // Cards per player (default: 10)
	roundTimer?: number | null; // seconds; null = no timer
	packs?: string[]; // card packs dealt; Base is always included (see CARD_PACKS)
	deckID?: string; // a player-made deck to deal as well
	deckOnly?: boolean; // deal only that deck, with no packs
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
	roundTimer: 60,
	packs: ['Base'],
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
