import { CardProps } from './components/Card/Card';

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
}

export interface PlayerInfo {
	cards: CardProps[];
	name: string;
	pID: number;
	roundState: string;
	type: string;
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
