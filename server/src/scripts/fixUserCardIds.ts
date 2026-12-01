/**
 * One-off repair for user cards that were stored under official card ids.
 *
 * User cards used to get ids from `cards:nextId` starting at 1, the same range as official
 * cards (1-1322), and both live at `card:{id}`. So either:
 * - a user submission overwrote an official card's hash. That official id is still in its
 *   pack's set, so the user's (possibly unmoderated) text was dealt in games; or
 * - re-seeding overwrote a user card. Its text is gone, but its id is still in the user lists,
 *   so the official card showed up as a community card.
 *
 * For each user-listed id in the official range this moves a surviving user card to a new id
 * (with its votes) and drops ids whose user card is gone. Then every official card hash is
 * restored from source data.
 *
 * Run it when few people are voting: a vote cast on a card while it is being moved can be
 * left on the old id.
 *
 * Dry run by default. Usage (from server/):
 *   npx ts-node -r tsconfig-paths/register --transpile-only src/scripts/fixUserCardIds.ts [--apply]
 * In production (from the built server):
 *   NODE_ENV=production node dist/scripts/fixUserCardIds.js [--apply]
 */
if (process.env.NODE_ENV === 'production') {
	require('module-alias/register');
}
import dotenv from 'dotenv';
import path from 'path';
import { Redis } from 'ioredis';
import officialCards from '@/data/cards';
import { Card } from '@/data/types';
import { USER_CARD_ID_START } from '@/services/cardService';

const USER_LISTS = ['pending', 'approved', 'rejected'].flatMap(status => ['A', 'Q'].map(type => `cards:user:${status}:${type}`));
const PENDING_RANKINGS = ['cards:pending:by_upvotes', 'cards:pending:by_net_score', 'cards:pending:by_controversial'];
const DUPLICATE_FLAGS = 'cards:pending:with_duplicate_flags';
const VOTE_TYPES = ['up', 'down', 'duplicate'];

export interface FixReport {
	moved: Array<{ from: number; to: number; text: string }>;
	lost: number[]; // user-listed ids whose user card had been overwritten by an official one
	officialRestored: number[]; // official ids whose hash wasn't the official card
}

// Every vote key that carries a card id.
const voteKeys = async (redis: Redis, id: number): Promise<string[]> => {
	const keys = [...VOTE_TYPES.map(t => `vote:${id}:${t}`), `vote:stats:${id}`];
	let cursor = '0';
	do {
		const [next, found] = await redis.scan(cursor, 'MATCH', `votes:user:*:${id}`, 'COUNT', 500);
		keys.push(...found);
		cursor = next;
	} while (cursor !== '0');
	const present: string[] = [];
	for (const key of keys) if (await redis.exists(key)) present.push(key);
	return present;
};

const officialHash = (card: Card) => ({
	id: card.id,
	cardType: card.cardType,
	text: card.text,
	numAnswers: card.numAnswers,
	expansion: card.expansion,
	source: 'official',
});

const nextUserCardId = async (redis: Redis): Promise<number> => Number(await redis.eval(
	"local v = tonumber(redis.call('GET', KEYS[1]) or '0') if v < tonumber(ARGV[1]) then redis.call('SET', KEYS[1], ARGV[1]) end return redis.call('INCR', KEYS[1])",
	1,
	'cards:nextId',
	USER_CARD_ID_START - 1
));

// vote:{id}:{type} and vote:stats:{id} carry the id in the middle; votes:user:{session}:{id} at the end.
const renamedVoteKey = (key: string, from: number, to: number): string => key.startsWith('votes:user:')
	? key.slice(0, key.length - String(from).length) + to
	: key.replace(`:${from}`, `:${to}`);

export async function fixUserCardIds(redis: Redis, cards: Card[], { apply }: { apply: boolean }): Promise<FixReport> {
	const official = new Map(cards.map(card => [card.id, card]));
	const report: FixReport = { moved: [], lost: [], officialRestored: [] };

	// User-listed ids that fall in the official range.
	const clashing = new Set<number>();
	for (const list of USER_LISTS) {
		for (const id of (await redis.zrange(list, 0, -1)).map(Number)) {
			if (official.has(id)) clashing.add(id);
		}
	}

	for (const id of [...clashing].sort((a, b) => a - b)) {
		const hash = await redis.hgetall(`card:${id}`);
		const keys = await voteKeys(redis, id);

		if (hash.source === 'user') {
			const to = apply ? await nextUserCardId(redis) : -1;
			report.moved.push({ from: id, to, text: hash.text ?? '' });
			if (!apply) continue;

			const tx = redis.multi();
			tx.hset(`card:${to}`, { ...hash, id: to });
			for (const list of [...USER_LISTS, ...PENDING_RANKINGS]) {
				const score = await redis.zscore(list, String(id));
				if (score !== null) tx.zadd(list, score, String(to)).zrem(list, String(id));
			}
			if (await redis.sismember(DUPLICATE_FLAGS, String(id))) tx.sadd(DUPLICATE_FLAGS, String(to)).srem(DUPLICATE_FLAGS, String(id));
			for (const key of keys) tx.rename(key, renamedVoteKey(key, id, to));
			await tx.exec();
		} else {
			// The user card was overwritten (or never existed): only its list entries and votes remain.
			report.lost.push(id);
			if (!apply) continue;

			const tx = redis.multi();
			for (const list of [...USER_LISTS, ...PENDING_RANKINGS]) tx.zrem(list, String(id));
			tx.srem(DUPLICATE_FLAGS, String(id));
			if (keys.length) tx.del(...keys);
			await tx.exec();
		}
	}

	// Put back every official card whose hash isn't exactly the official one.
	for (const card of cards) {
		const stored = await redis.hgetall(`card:${card.id}`);
		const expected = officialHash(card);
		const intact = Object.keys(stored).length === Object.keys(expected).length
			&& Object.entries(expected).every(([field, value]) => stored[field] === String(value));
		if (intact) continue;
		report.officialRestored.push(card.id);
		if (apply) await redis.multi().del(`card:${card.id}`).hset(`card:${card.id}`, expected).exec();
	}

	return report;
}

if (require.main === module) {
	// Same .env as the server (src/index.ts), so the script repairs the server's Redis, not a default one.
	dotenv.config({ path: path.join(__dirname, '../../../.env') });
	const apply = process.argv.includes('--apply');
	const redisHost = process.env.REDIS_HOST || 'localhost';
	const redisPort = Number(process.env.REDIS_PORT || 6379);
	console.log(`Redis: ${redisHost}:${redisPort}`);
	const redis = new Redis({
		host: redisHost,
		port: redisPort,
	});
	fixUserCardIds(redis, officialCards as Card[], { apply })
		.then(report => {
			console.log(apply ? 'Applied.' : 'Dry run: nothing written. Re-run with --apply to fix.');
			console.log(`User cards moved to new ids: ${report.moved.length}`);
			for (const m of report.moved) console.log(`  ${m.from} -> ${apply ? m.to : '(new id)'}`);
			console.log(`User list entries whose card was already overwritten (removed): ${report.lost.length}${report.lost.length ? ` [${report.lost.join(', ')}]` : ''}`);
			console.log(`Official cards restored: ${report.officialRestored.length}${report.officialRestored.length ? ` [${report.officialRestored.join(', ')}]` : ''}`);
		})
		.catch(error => {
			console.error('Fix failed:', error instanceof Error ? error.message : error);
			process.exitCode = 1;
		})
		.finally(() => redis.quit());
}
