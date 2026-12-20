import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Redis from 'ioredis';
import { CardService } from './cardService';
import { DECK_TTL_SECONDS, DeckService, MAX_REPORTS_KEPT } from './deckService';

// A database of its own, flushed before each test. Test files run in parallel.
const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), db: 10 });
const service = new DeckService(redis);
const input = { title: 'Office party', prompts: ['Why _?'], answers: ['<b>Karen</b>', 'Salt & vinegar'] };
const edited = { title: 'Edited', prompts: [], answers: ['New'] };

beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => {
	await redis.flushdb();
	await redis.quit();
});

describe('creating and reading a deck', () => {
	it('returns the deck as typed, without the key hash', async () => {
		const { id, editKey } = await service.create(input);
		expect(id).toMatch(/^[0-9a-f]{16}$/);
		expect(Buffer.from(editKey, 'base64url')).toHaveLength(16);
		expect(await service.get(id)).toEqual({ ...input, id, createdAt: expect.any(String), updatedAt: expect.any(String) });
	});

	it('never stores the edit key itself, and sets an expiry', async () => {
		const { id, editKey } = await service.create(input);
		expect(await redis.get(`deck:${id}`)).not.toContain(editKey);
		expect(await redis.ttl(`deck:${id}`)).toBeGreaterThan(DECK_TTL_SECONDS - 10);
	});

	it.each([undefined, null, '', '*', '../x', '__proto__', '0123456789ABCDEF', '0123456789abcdef', ['0123456789abcdef']])('finds nothing for the id %j', async id => {
		await service.create(input);
		expect(await service.get(id)).toBeNull();
	});

	it('survives a card reset', async () => {
		const { id } = await service.create(input);
		await new CardService(redis).resetAllCards();
		expect(await service.get(id)).not.toBeNull();
	});
});

describe('editing a deck', () => {
	it('replaces the cards and renews the expiry, keeping the id, key and creation date', async () => {
		const { id, editKey } = await service.create(input);
		const before = await service.get(id);
		await redis.expire(`deck:${id}`, 100);
		expect(await service.update(id, editKey, edited)).toBe('ok');
		expect(await service.get(id)).toMatchObject({ ...edited, id, createdAt: before!.createdAt });
		expect(await redis.ttl(`deck:${id}`)).toBeGreaterThan(100);
		expect(await service.update(id, editKey, input)).toBe('ok');
	});

	it.each([undefined, null, '', 'wrong', 5, {}, ['x']])('refuses the key %j', async key => {
		const { id } = await service.create(input);
		expect(await service.update(id, key, edited)).toBe('wrong-key');
		expect(await service.delete(id, key)).toBe('wrong-key');
		expect(await service.get(id)).toMatchObject(input);
	});

	it('refuses the stored hash and another deck\'s key', async () => {
		const { id } = await service.create(input);
		const other = await service.create(input);
		const { editKeyHash } = JSON.parse((await redis.get(`deck:${id}`))!);
		expect(await service.update(id, editKeyHash, edited)).toBe('wrong-key');
		expect(await service.update(id, other.editKey, edited)).toBe('wrong-key');
	});

	it('reports a deck that is not there', async () => {
		expect(await service.update('0123456789abcdef', 'key', edited)).toBe('missing');
		expect(await service.delete('0123456789abcdef', 'key')).toBe('missing');
	});

	it('does not bring back a deck deleted while the edit was being saved', async () => {
		const { id, editKey } = await service.create(input);
		const set = vi.spyOn(redis, 'set').mockImplementationOnce((async (...args: any[]) => {
			await redis.del(`deck:${id}`);
			return (redis.set as any)(...args);
		}) as any);
		expect(await service.update(id, editKey, edited)).toBe('missing');
		set.mockRestore();
		expect(await service.get(id)).toBeNull();
	});
});

describe('deleting a deck', () => {
	it('removes the deck and its reports', async () => {
		const { id, editKey } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		expect(await service.delete(id, editKey)).toBe('ok');
		expect(await service.get(id)).toBeNull();
		expect(await redis.keys('*')).toEqual([]);
	});
});

describe('reports and takedown', () => {
	it('lists reported decks, most reported first, with the newest report first', async () => {
		const once = await service.create(input);
		const twice = await service.create(input);
		await service.report(once.id, { reason: 'other', details: '' });
		await service.report(twice.id, { reason: 'illegal', details: 'first' });
		await service.report(twice.id, { reason: 'copyright', details: 'second' });

		const listed = await service.listReported();
		expect(listed.map(({ deck, reportCount }) => [deck.id, reportCount])).toEqual([[twice.id, 2], [once.id, 1]]);
		expect(listed[0].reports).toEqual([
			{ reason: 'copyright', details: 'second', at: expect.any(String) },
			{ reason: 'illegal', details: 'first', at: expect.any(String) },
		]);
		expect(JSON.stringify(listed)).not.toContain('editKeyHash');
	});

	it('keeps only the newest reports but counts them all', async () => {
		const { id } = await service.create(input);
		for (let i = 0; i <= MAX_REPORTS_KEPT; i++) await service.report(id, { reason: 'other', details: `${i}` });
		const [{ reportCount, reports }] = await service.listReported();
		expect(reportCount).toBe(MAX_REPORTS_KEPT + 1);
		expect(reports).toHaveLength(MAX_REPORTS_KEPT);
		expect(reports[0].details).toBe(`${MAX_REPORTS_KEPT}`);
	});

	it('keeps open reports as long as the deck when it is edited', async () => {
		const { id, editKey } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		await redis.expire(`deck-reports:${id}`, 100);
		await service.update(id, editKey, edited);
		expect(await redis.ttl(`deck-reports:${id}`)).toBeGreaterThan(DECK_TTL_SECONDS - 10);
	});

	it('will not report a deck that is not there', async () => {
		expect(await service.report('0123456789abcdef', { reason: 'other', details: '' })).toBe(false);
		expect(await redis.keys('*')).toEqual([]);
	});

	it('forgets reported decks that have expired', async () => {
		const { id } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		await redis.del(`deck:${id}`);
		expect(await service.listReported()).toEqual([]);
		expect(await redis.keys('*')).toEqual([]);
	});

	it('looks past a full page of expired decks', async () => {
		const { id } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		for (let i = 0; i < 50; i++) await redis.zadd('decks:reported', 9, i.toString(16).padStart(16, '0'));
		expect((await service.listReported()).map(({ deck }) => deck.id)).toEqual([id]);
	});

	it('takes a deck down for everyone, its maker included', async () => {
		const { id, editKey } = await service.create(input);
		await service.report(id, { reason: 'illegal', details: '' });
		expect(await service.remove(id)).toBe(true);
		expect(await service.get(id)).toBeNull();
		expect(await service.update(id, editKey, edited)).toBe('missing');
		expect(await service.report(id, { reason: 'other', details: '' })).toBe(false);
		expect(await service.listReported()).toEqual([]);
		expect(await service.remove(id)).toBe(false);
	});

	it('keeps a deck down when an edit lands at the same moment', async () => {
		const { id, editKey } = await service.create(input);
		const set = vi.spyOn(redis, 'set').mockImplementationOnce((async (...args: any[]) => {
			await service.remove(id);
			return (redis.set as any)(...args);
		}) as any);
		await service.update(id, editKey, edited);
		set.mockRestore();
		expect(await service.get(id)).toBeNull();
	});

	it('dismisses reports and keeps the deck', async () => {
		const { id } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		await service.dismiss(id);
		expect(await service.listReported()).toEqual([]);
		expect(await service.get(id)).toMatchObject(input);
	});

	it('surfaces a failed Redis command', async () => {
		const { id } = await service.create(input);
		await redis.set('decks:reported', 'wrong type');
		await expect(service.report(id, { reason: 'other', details: '' })).rejects.toThrow('WRONGTYPE');
	});
});

describe('loading a deck for a game', () => {
	it('escapes card text, counts blanks and numbers the cards', async () => {
		const { id } = await service.create({ title: 'A & B', prompts: ['No blank', '<img onerror=x> _', '_ + _ = _'], answers: ['Salt & "vinegar"', "It's"] });
		const deck = (await service.loadForGame(id))!;
		expect(deck.title).toBe('A & B');
		expect(deck.prompts.map(c => [c.id, c.text, c.numAnswers])).toEqual([
			[999500, 'No blank', 1],
			[999501, '&lt;img onerror=x&gt; _', 1],
			[999502, '_ + _ = _', 3],
		]);
		expect(deck.answers).toEqual([
			{ id: 999000, cardType: 'A', text: 'Salt &amp; &quot;vinegar&quot;', numAnswers: 0, expansion: 'Custom' },
			{ id: 999001, cardType: 'A', text: 'It&#39;s', numAnswers: 0, expansion: 'Custom' },
		]);
	});

	it('renews the expiry of the deck and its reports', async () => {
		const { id } = await service.create(input);
		await service.report(id, { reason: 'other', details: '' });
		await redis.multi().expire(`deck:${id}`, 60).expire(`deck-reports:${id}`, 60).exec();
		await service.loadForGame(id);
		expect(await redis.ttl(`deck:${id}`)).toBeGreaterThan(DECK_TTL_SECONDS - 10);
		expect(await redis.ttl(`deck-reports:${id}`)).toBeGreaterThan(DECK_TTL_SECONDS - 10);
	});

	it('finds nothing for a deck that is missing or taken down', async () => {
		expect(await service.loadForGame('0123456789abcdef')).toBeNull();
		const { id } = await service.create(input);
		await service.remove(id);
		expect(await service.loadForGame(id)).toBeNull();
	});

	it('counts plays per deck', async () => {
		await service.countPlay('0123456789abcdef');
		await service.countPlay('0123456789abcdef');
		expect(await redis.hgetall('decks:plays')).toEqual({ '0123456789abcdef': '2' });
	});
});
