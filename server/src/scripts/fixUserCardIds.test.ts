import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { Card } from '@/data/types';
import { CardService, USER_CARD_ID_START } from '@/services/cardService';
import { fixUserCardIds } from './fixUserCardIds';

// A database of its own: the fix scans and rewrites shared key names like card:{id}.
const redis = new Redis({
	host: process.env.REDIS_HOST || 'localhost',
	port: Number(process.env.REDIS_PORT || 6379),
	db: 14,
});

const official: Card[] = [
	{ id: 1, cardType: 'A', text: 'Puppies.', numAnswers: 0, expansion: 'Base' },
	{ id: 2, cardType: 'A', text: 'Fear itself.', numAnswers: 0, expansion: 'Base' },
	{ id: 3, cardType: 'Q', text: 'What ruined the party? _', numAnswers: 1, expansion: 'Base' },
];
const officialHash = (card: Card) => ({ id: String(card.id), cardType: card.cardType, text: card.text, numAnswers: String(card.numAnswers), expansion: card.expansion, source: 'official' });

const seedOfficial = async () => {
	for (const card of official) {
		await redis.hset(`card:${card.id}`, officialHash(card));
		await redis.sadd(`cards:official:Base:${card.cardType}`, card.id);
	}
};
// A user submission written over official card 2, the way the old id counter did it.
const userCardOver2 = async () => {
	await redis.hset('card:2', { id: 2, cardType: 'A', text: 'My unmoderated card', numAnswers: 0, expansion: 'user-generated', source: 'user', userId: 'u1', status: 'pending', createdAt: 1000 });
	await redis.zadd('cards:user:pending:A', 1000, 2);
	await redis.zadd('cards:pending:by_upvotes', 4, 2);
	await redis.sadd('cards:pending:with_duplicate_flags', 2);
	await redis.sadd('vote:2:up', 'sessionA');
	await redis.hset('vote:stats:2', { upvotes: 4 });
	await redis.hset('votes:user:sessionA:2', { type: 'up' });
	await redis.hset('votes:user:sessionB:12', { type: 'up' }); // a different card whose id ends in 2
};

afterAll(async () => {
	await redis.flushdb();
	await redis.quit();
});

describe('fixUserCardIds', () => {
	beforeEach(async () => {
		await redis.flushdb();
		await seedOfficial();
	});

	it('changes nothing when there is nothing to fix', async () => {
		const report = await fixUserCardIds(redis, official, { apply: true });
		expect(report).toEqual({ moved: [], lost: [], officialRestored: [] });
		expect(await redis.hgetall('card:1')).toEqual(officialHash(official[0]));
	});

	it('reports but writes nothing on a dry run', async () => {
		await userCardOver2();
		const report = await fixUserCardIds(redis, official, { apply: false });

		expect(report.moved).toEqual([{ from: 2, to: -1, text: 'My unmoderated card' }]);
		expect(report.officialRestored).toEqual([2]);
		expect((await redis.hgetall('card:2')).source).toBe('user');
		expect(await redis.zscore('cards:user:pending:A', '2')).toBe('1000');
	});

	it('moves a user card off an official id, with its votes, and restores the official card', async () => {
		await userCardOver2();
		const report = await fixUserCardIds(redis, official, { apply: true });
		const to = USER_CARD_ID_START;

		expect(report.moved).toEqual([{ from: 2, to, text: 'My unmoderated card' }]);
		expect(await redis.hgetall(`card:${to}`)).toMatchObject({ id: String(to), text: 'My unmoderated card', source: 'user', status: 'pending' });
		expect(await redis.zscore('cards:user:pending:A', String(to))).toBe('1000');
		expect(await redis.zscore('cards:user:pending:A', '2')).toBeNull();
		expect(await redis.zscore('cards:pending:by_upvotes', String(to))).toBe('4');
		expect(await redis.sismember('cards:pending:with_duplicate_flags', String(to))).toBe(1);
		expect(await redis.smembers(`vote:${to}:up`)).toEqual(['sessionA']);
		expect(await redis.hgetall(`vote:stats:${to}`)).toEqual({ upvotes: '4' });
		expect(await redis.hgetall(`votes:user:sessionA:${to}`)).toEqual({ type: 'up' });
		expect(await redis.exists('vote:2:up', 'vote:stats:2', 'votes:user:sessionA:2')).toBe(0);
		expect(await redis.hgetall('votes:user:sessionB:12')).toEqual({ type: 'up' });

		expect(await redis.hgetall('card:2')).toEqual(officialHash(official[1]));
		expect(await redis.sismember('cards:official:Base:A', '2')).toBe(1);
	});

	it('drops user list entries whose card was already overwritten by an official one', async () => {
		await redis.zadd('cards:user:approved:A', 500, 1);
		await redis.sadd('vote:1:up', 'sessionA');
		await redis.hset('votes:user:sessionA:1', { type: 'up' });

		const report = await fixUserCardIds(redis, official, { apply: true });

		expect(report.lost).toEqual([1]);
		expect(await redis.zcard('cards:user:approved:A')).toBe(0);
		expect(await redis.exists('vote:1:up', 'votes:user:sessionA:1')).toBe(0);
		expect(await redis.hgetall('card:1')).toEqual(officialHash(official[0]));
	});

	it('leaves user cards outside the official range alone', async () => {
		await redis.hset('card:5000', { id: 5000, text: 'Fine card', source: 'user' });
		await redis.zadd('cards:user:approved:A', 1, 5000);
		const report = await fixUserCardIds(redis, official, { apply: true });

		expect(report).toEqual({ moved: [], lost: [], officialRestored: [] });
		expect(await redis.zscore('cards:user:approved:A', '5000')).toBe('1');
	});

	it('restores an official card that picked up extra fields', async () => {
		await redis.hset('card:3', { status: 'approved' });
		const report = await fixUserCardIds(redis, official, { apply: true });

		expect(report.officialRestored).toEqual([3]);
		expect(await redis.hgetall('card:3')).toEqual(officialHash(official[2]));
	});

	it('is safe to run twice', async () => {
		await userCardOver2();
		await fixUserCardIds(redis, official, { apply: true });
		expect(await fixUserCardIds(redis, official, { apply: true })).toEqual({ moved: [], lost: [], officialRestored: [] });
	});
});

describe('CardService user card ids', () => {
	beforeEach(async () => {
		await redis.flushdb();
		await seedOfficial();
	});

	it('starts above the official range, even with an old counter left over', async () => {
		await redis.set('cards:nextId', 11);
		const service = new CardService(redis as any);
		const first = await service.submitUserCard({ cardType: 'A', text: 'New card', numAnswers: 0, expansion: 'user-generated', userId: 'u1' } as any);
		const second = await service.submitUserCard({ cardType: 'A', text: 'Another', numAnswers: 0, expansion: 'user-generated', userId: 'u1' } as any);

		expect(first).toBe(USER_CARD_ID_START);
		expect(second).toBe(USER_CARD_ID_START + 1);
		expect(await redis.hgetall('card:11')).toEqual({});
	});

	it('keeps counting from a counter that is already past the start', async () => {
		await redis.set('cards:nextId', USER_CARD_ID_START + 41);
		const service = new CardService(redis as any);
		expect(await service.submitUserCard({ cardType: 'Q', text: 'Why _?', numAnswers: 1, expansion: 'user-generated', userId: 'u1' } as any)).toBe(USER_CARD_ID_START + 42);
	});
});
