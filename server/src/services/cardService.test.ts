import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import cards from '@/data/cards';
import { CardService, displayLength, MAX_COMMUNITY_ANSWER_LENGTH, MAX_COMMUNITY_PROMPT_LENGTH, USER_CARD_ID_START } from './cardService';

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

describe('Community pack', () => {
	const service = new CardService(redis as any);
	// Adds a card hash and, when listed, its id to the approved list for its type.
	const addCard = async (id: number, fields: Record<string, string | number>, listed = true) => {
		await redis.hset(`card:${id}`, { id, source: 'user', status: 'approved', cardType: 'A', numAnswers: 0, text: `Card ${id}`, ...fields });
		if (listed) await redis.zadd(`cards:user:approved:${fields.cardType ?? 'A'}`, 1, id);
	};

	beforeEach(async () => {
		await redis.flushdb();
	});

	it('deals only approved player cards', async () => {
		await addCard(USER_CARD_ID_START, {});
		await addCard(USER_CARD_ID_START + 1, { status: 'pending' });
		await addCard(USER_CARD_ID_START + 2, { status: 'rejected' });
		await addCard(USER_CARD_ID_START + 3, { source: 'official' });
		await addCard(USER_CARD_ID_START + 4, { cardType: 'Q', numAnswers: 1 }, false);
		await redis.zadd('cards:user:approved:A', 1, USER_CARD_ID_START + 4); // listed under the wrong type
		await addCard(12, {}); // an old id that collided with an official card
		await redis.zadd('cards:user:approved:A', 1, USER_CARD_ID_START + 99); // hash gone

		const cards = await service.getShuffledAnswerCards('Community');
		expect(cards.map(c => c.id)).toEqual([USER_CARD_ID_START]);
		expect(cards[0]).toMatchObject({ cardType: 'A', numAnswers: 0, expansion: 'Community' });
	});

	it('escapes card text so it renders as text, not HTML', async () => {
		await addCard(USER_CARD_ID_START, { text: '<img src=x onerror=alert(1)>' });
		await addCard(USER_CARD_ID_START + 1, { text: `Tom & Jerry's "<3"` });
		await addCard(USER_CARD_ID_START + 2, { text: '<script>alert(1)</script>' });

		const texts = (await service.getCommunityCards('A')).map(c => c.text).sort();
		expect(texts).toEqual([
			'&lt;img src=x onerror=alert(1)&gt;',
			'&lt;script&gt;alert(1)&lt;/script&gt;',
			'Tom &amp; Jerry&#39;s &quot;&lt;3&quot;',
		]);
	});

	it('deals prompts asking for 1 to 3 answers and skips the rest', async () => {
		for (const [offset, numAnswers] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 4], [5, 50], [6, 'two'], [7, 1.5]] as const) {
			await addCard(USER_CARD_ID_START + offset, { cardType: 'Q', numAnswers, text: 'Why _?' });
		}
		const prompts = await service.getShuffledQuestionCards('Community');
		expect(prompts.map(c => c.numAnswers).sort()).toEqual([1, 2, 3]);
		// The multi-answer filter applies to Community prompts too.
		expect((await service.getShuffledQuestionCards('Community', 0)).map(c => c.numAnswers).sort()).toEqual([2, 3]);
	});

	it('caps card length at the longest official card', () => {
		// Official text holds markup and entities; count it as the client sizes it (raw length errs long).
		const longest = (type: 'A' | 'Q') => Math.max(...cards.filter(c => c.cardType === type).map(c => displayLength(type, c.text)));
		expect(MAX_COMMUNITY_ANSWER_LENGTH).toBe(longest('A'));
		expect(MAX_COMMUNITY_PROMPT_LENGTH).toBe(longest('Q'));
	});

	it('skips cards too long to fit on a card', async () => {
		await addCard(USER_CARD_ID_START, { text: 'a'.repeat(MAX_COMMUNITY_ANSWER_LENGTH) });
		await addCard(USER_CARD_ID_START + 1, { text: 'a'.repeat(MAX_COMMUNITY_ANSWER_LENGTH + 1) });
		await addCard(USER_CARD_ID_START + 2, { text: 'a'.repeat(500) });
		// A blank is drawn as ten underscores, so it counts as ten characters.
		await addCard(USER_CARD_ID_START + 3, { cardType: 'Q', numAnswers: 1, text: 'q'.repeat(MAX_COMMUNITY_PROMPT_LENGTH - 10) + '_' });
		await addCard(USER_CARD_ID_START + 4, { cardType: 'Q', numAnswers: 1, text: 'q'.repeat(MAX_COMMUNITY_PROMPT_LENGTH - 9) + '_' });
		expect((await service.getCommunityCards('A')).map(c => c.id)).toEqual([USER_CARD_ID_START]);
		expect((await service.getCommunityCards('Q')).map(c => c.id)).toEqual([USER_CARD_ID_START + 3]);
	});

	it('counts what a game would deal', async () => {
		expect(await service.getCommunityCardCounts()).toEqual({ answers: 0, prompts: 0 });
		await addCard(USER_CARD_ID_START, {});
		await addCard(USER_CARD_ID_START + 1, { status: 'pending' });
		await addCard(USER_CARD_ID_START + 2, { cardType: 'Q', numAnswers: 2 });
		await addCard(USER_CARD_ID_START + 3, { cardType: 'Q', numAnswers: 9 });
		expect(await service.getCommunityCardCounts()).toEqual({ answers: 1, prompts: 1 });
	});

	it('stores submitted prompts as Pick 1 to Pick 3', async () => {
		const submit = (numAnswers: unknown, cardType = 'Q') =>
			service.submitUserCard({ cardType, text: 'Why _?', numAnswers, expansion: 'user-generated', userId: 'u1' } as any);
		const picks = [];
		for (const n of [2, 3, 50, 0, -4, 'abc', null, 2.9]) {
			picks.push(Number(await redis.hget(`card:${await submit(n)}`, 'numAnswers')));
		}
		expect(picks).toEqual([2, 3, 3, 1, 1, 1, 1, 2]);
		expect(await redis.hget(`card:${await submit(3, 'A')}`, 'numAnswers')).toBe('0');
	});
});
