import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { CardService, USER_CARD_ID_START } from './cardService';

// A database of its own (fixUserCardIds tests use 14); flushed before each test. Test files run in parallel.
const redis = new Redis({
	host: process.env.REDIS_HOST || 'localhost',
	port: Number(process.env.REDIS_PORT || 6379),
	db: 13,
});

afterAll(async () => {
	await redis.flushdb();
	await redis.quit();
});

describe('CardService user card ids', () => {
	beforeEach(async () => {
		await redis.flushdb();
		await redis.hset('card:11', { id: 11, text: 'Official card', source: 'official' });
	});

	it('starts above the official range, even with an old counter left over', async () => {
		await redis.set('cards:nextId', 11);
		const service = new CardService(redis as any);
		const first = await service.submitUserCard({ cardType: 'A', text: 'New card', numAnswers: 0, expansion: 'user-generated', userId: 'u1' } as any);
		const second = await service.submitUserCard({ cardType: 'A', text: 'Another', numAnswers: 0, expansion: 'user-generated', userId: 'u1' } as any);

		expect(first).toBe(USER_CARD_ID_START);
		expect(second).toBe(USER_CARD_ID_START + 1);
		expect(await redis.hgetall('card:11')).toEqual({ id: '11', text: 'Official card', source: 'official' });
	});

	it('keeps counting from a counter that is already past the start', async () => {
		await redis.set('cards:nextId', USER_CARD_ID_START + 41);
		const service = new CardService(redis as any);
		expect(await service.submitUserCard({ cardType: 'Q', text: 'Why _?', numAnswers: 1, expansion: 'user-generated', userId: 'u1' } as any)).toBe(USER_CARD_ID_START + 42);
	});
});
