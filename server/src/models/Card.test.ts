import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import cards from '@/data/cards';
import { CardService } from '@/services/cardService';
import { getShuffledACard, getShuffledQCard, initializeCardService } from './Card';

const countOf = (pack: string, type: 'A' | 'Q', numAnswers?: (n: number) => boolean) =>
	cards.filter(c => c.expansion === pack && c.cardType === type && (!numAnswers || numAnswers(c.numAnswers))).length;

describe('Card decks from the static card list (Redis unavailable)', () => {
	beforeAll(() => initializeCardService(null as unknown as CardService));

	it('deals answers from the pack asked for, not always Base', async () => {
		const deck = await getShuffledACard('NSFH');
		expect(deck).toHaveLength(countOf('NSFH', 'A'));
		expect(deck.every(c => c.expansion === 'NSFH' && c.cardType === 'A')).toBe(true);
	});

	it('deals every prompt, Pick 2 and Pick 3 included, when no pick count is given', async () => {
		const deck = await getShuffledQCard('Base');
		expect(deck).toHaveLength(countOf('Base', 'Q'));
		expect(deck.some(c => c.numAnswers > 1)).toBe(true);
	});

	it('still filters by pick count when asked', async () => {
		expect(await getShuffledQCard('Base', 1)).toHaveLength(countOf('Base', 'Q', n => n === 1));
		expect(await getShuffledQCard('Base', 0)).toHaveLength(countOf('Base', 'Q', n => n > 1));
	});

	it('returns nothing for a pack that does not exist', async () => {
		expect(await getShuffledACard('NoSuchPack')).toEqual([]);
	});
});

describe('Card decks from Redis', () => {
	// A database of its own (other suites use 0, 13 and 14); flushed before seeding.
	const redis = new Redis({ host: process.env.REDIS_HOST || 'localhost', port: Number(process.env.REDIS_PORT || 6379), db: 12 });

	beforeAll(async () => {
		await redis.flushdb();
		const service = new CardService(redis);
		await service.seedOfficialCards(cards);
		initializeCardService(service);
	});
	afterAll(async () => {
		initializeCardService(null as unknown as CardService);
		await redis.flushdb();
		await redis.quit();
	});

	it('deals every prompt in a pack, Pick 2 and Pick 3 included', async () => {
		const deck = await getShuffledQCard('CAHe2');
		expect(deck).toHaveLength(countOf('CAHe2', 'Q'));
		expect(deck.filter(c => c.numAnswers > 1)).toHaveLength(countOf('CAHe2', 'Q', n => n > 1));
	});

	it('deals answers from the pack asked for', async () => {
		const deck = await getShuffledACard('CAHxmas');
		expect(deck.map(c => c.id).sort()).toEqual(cards.filter(c => c.expansion === 'CAHxmas' && c.cardType === 'A').map(c => c.id).sort());
	});
});
