import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Redis } from 'ioredis';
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

export type DeckChange = 'ok' | 'wrong-key' | 'missing';

// Decks nobody edits for this long expire.
export const DECK_TTL_SECONDS = 180 * 24 * 60 * 60;
export const MAX_REPORTS_KEPT = 20;
const MAX_REPORTED_LISTED = 50;

const REMOVED = 'decks:removed';
const REPORTED = 'decks:reported';
const deckKey = (id: string) => `deck:${id}`;
const reportsKey = (id: string) => `deck-reports:${id}`;

const isDeckID = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);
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
