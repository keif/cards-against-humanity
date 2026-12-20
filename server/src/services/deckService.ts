import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Redis } from 'ioredis';
import { Card } from '@/data/types';
import { escapeHtml } from '@/services/cardService';
import { DeckInput, DeckReport } from '@/utils/deckInput';

export interface Deck extends DeckInput {
	id: string;
	createdAt: string;
	updatedAt: string;
}

interface StoredDeck extends Deck {
	editKeyHash: string;
}

export interface ReportedDeck {
	deck: Deck;
	reportCount: number;
	reports: (DeckReport & { at: string })[]; // newest first, at most MAX_REPORTS_KEPT
}

// A deck as a game deals it: card text is HTML-escaped, the title is not.
export interface DealtDeck {
	title: string;
	prompts: Card[];
	answers: Card[];
}

export type DeckChange = 'ok' | 'wrong-key' | 'missing';

// Decks nobody plays or edits for this long expire.
export const DECK_TTL_SECONDS = 180 * 24 * 60 * 60;
export const MAX_REPORTS_KEPT = 20;
const MAX_REPORTED_LISTED = 50;

// Card ids are handed out per game. These start clear of official and player-submitted ids, and
// stay under the largest id a client may send (see InputValidator.validateCardId).
const ANSWER_ID_START = 500000;
const PROMPT_ID_START = 600000;
const DECK_EXPANSION = 'Custom';

const REMOVED = 'decks:removed';
const REPORTED = 'decks:reported';
const PLAYS = 'decks:plays';
const deckKey = (id: string) => `deck:${id}`;
const reportsKey = (id: string) => `deck-reports:${id}`;

export const isDeckID = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);
const hashKey = (editKey: string): string => createHash('sha256').update(editKey).digest('hex');
const keyMatches = (editKey: unknown, editKeyHash: string): boolean =>
	typeof editKey === 'string' && timingSafeEqual(Buffer.from(hashKey(editKey)), Buffer.from(editKeyHash));

const withoutKey = ({ editKeyHash: _hash, ...deck }: StoredDeck): Deck => deck;

/**
 * Player-made decks. Text is stored as typed, not HTML-escaped.
 *
 * Redis data structure (none of it matches card:* or cards:*, so resetting cards leaves decks alone):
 * - deck:{id} -> JSON StoredDeck, expires after DECK_TTL_SECONDS
 * - decks:removed -> Set of ids taken down by a moderator. Kept apart from the deck so an edit
 *   saved at the same moment can't undo a takedown.
 * - decks:reported -> Sorted set of ids, scored by open reports
 * - deck-reports:{id} -> List of the newest reports, as JSON
 * - decks:plays -> Hash of id to the number of parties started with it
 */
export class DeckService {
	constructor(private redis: Redis) {}

	/** Save a new deck. The edit key is returned only here; Redis keeps its hash. */
	async create(input: DeckInput): Promise<{ id: string; editKey: string }> {
		const id = randomBytes(8).toString('hex');
		const editKey = randomBytes(16).toString('base64url');
		const now = new Date().toISOString();
		const deck: StoredDeck = { ...input, id, createdAt: now, updatedAt: now, editKeyHash: hashKey(editKey) };
		const saved = await this.redis.set(deckKey(id), JSON.stringify(deck), 'EX', DECK_TTL_SECONDS, 'NX');
		if (!saved) throw new Error('Deck id already in use');
		return { id, editKey };
	}

	/** A deck players can use, or null if it never existed, expired, was deleted or was taken down. */
	async get(id: unknown): Promise<Deck | null> {
		const deck = await this.read(id);
		return deck && withoutKey(deck);
	}

	/** The deck's cards ready to deal, or null if it can't be used. Counts as use, so it renews the expiry. */
	async loadForGame(id: string): Promise<DealtDeck | null> {
		const deck = await this.read(id);
		if (!deck) return null;
		await this.exec(this.redis.multi().expire(deckKey(id), DECK_TTL_SECONDS).expire(reportsKey(id), DECK_TTL_SECONDS));
		const toCard = (cardType: 'A' | 'Q', firstID: number) => (text: string, i: number): Card => ({
			id: firstID + i,
			cardType,
			text: escapeHtml(text), // the game's card renderer draws text as HTML
			// Each blank is one underscore; a prompt without any still takes one answer.
			numAnswers: cardType === 'Q' ? Math.max(1, text.split('_').length - 1) : 0,
			expansion: DECK_EXPANSION,
		});
		return {
			title: deck.title,
			prompts: deck.prompts.map(toCard('Q', PROMPT_ID_START)),
			answers: deck.answers.map(toCard('A', ANSWER_ID_START)),
		};
	}

	/** Count a party started with this deck. */
	async countPlay(id: string): Promise<void> {
		await this.redis.hincrby(PLAYS, id, 1);
	}

	async update(id: string, editKey: unknown, input: DeckInput): Promise<DeckChange> {
		const deck = await this.read(id);
		if (!deck) return 'missing';
		if (!keyMatches(editKey, deck.editKeyHash)) return 'wrong-key';
		const updated: StoredDeck = { ...deck, ...input, updatedAt: new Date().toISOString() };
		// XX: a deck deleted since it was read stays deleted.
		const saved = await this.redis.set(deckKey(id), JSON.stringify(updated), 'EX', DECK_TTL_SECONDS, 'XX');
		if (!saved) return 'missing';
		await this.redis.expire(reportsKey(id), DECK_TTL_SECONDS); // open reports last as long as the deck
		return 'ok';
	}

	async delete(id: string, editKey: unknown): Promise<DeckChange> {
		const deck = await this.read(id);
		if (!deck) return 'missing';
		if (!keyMatches(editKey, deck.editKeyHash)) return 'wrong-key';
		await this.exec(this.redis.multi().del(deckKey(id), reportsKey(id)).zrem(REPORTED, id));
		return 'ok';
	}

	/** Returns false if there's no such deck. */
	async report(id: string, report: DeckReport): Promise<boolean> {
		if (!await this.read(id)) return false;
		await this.exec(this.redis.multi()
			.lpush(reportsKey(id), JSON.stringify({ ...report, at: new Date().toISOString() }))
			.ltrim(reportsKey(id), 0, MAX_REPORTS_KEPT - 1)
			.expire(reportsKey(id), DECK_TTL_SECONDS)
			.zincrby(REPORTED, 1, id));
		return true;
	}

	/** Reported decks still in use, most reported first. */
	async listReported(): Promise<ReportedDeck[]> {
		const ranked = await this.redis.zrevrange(REPORTED, 0, MAX_REPORTED_LISTED - 1, 'WITHSCORES');
		const listed: ReportedDeck[] = [];
		for (let i = 0; i < ranked.length; i += 2) {
			const id = ranked[i];
			const deck = await this.get(id);
			if (!deck) {
				// Expired, deleted or taken down since it was reported.
				await this.dismiss(id);
				continue;
			}
			const reports = (await this.redis.lrange(reportsKey(id), 0, -1)).map(report => JSON.parse(report));
			listed.push({ deck, reportCount: Number(ranked[i + 1]), reports });
		}
		// Every entry was stale and is now gone, so look at the ones ranked below them.
		if (ranked.length > 0 && listed.length === 0) return this.listReported();
		return listed;
	}

	/** Take a deck down. Returns false if there's no such deck. */
	async remove(id: string): Promise<boolean> {
		if (!await this.read(id)) return false;
		await this.exec(this.redis.multi().sadd(REMOVED, id).del(reportsKey(id)).zrem(REPORTED, id));
		return true;
	}

	/** Clear a deck's reports and keep the deck. */
	async dismiss(id: string): Promise<void> {
		await this.exec(this.redis.multi().del(reportsKey(id)).zrem(REPORTED, id));
	}

	private async read(id: unknown): Promise<StoredDeck | null> {
		if (!isDeckID(id)) return null;
		const [json, removed] = await Promise.all([this.redis.get(deckKey(id)), this.redis.sismember(REMOVED, id)]);
		return json && !removed ? JSON.parse(json) : null;
	}

	// exec() resolves even when a command inside failed, so surface the first error.
	private async exec(multi: ReturnType<Redis['multi']>): Promise<void> {
		const failed = (await multi.exec())?.find(([error]) => error);
		if (failed) throw failed[0];
	}
}

// Set once at startup, for the games to load decks from.
let deckService: DeckService | null = null;
export const initializeDeckService = (service: DeckService): void => { deckService = service; };
export const getDeckService = (): DeckService | null => deckService;
