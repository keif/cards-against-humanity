import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import Redis from 'ioredis';
import request from 'supertest';
import { createDeckRateLimiter } from '@/middleware/rateLimiter';
import { DeckService } from '@/services/deckService';
import logger from '@/utils/logger';
import { createDeckRouter, deckBodyParser } from './deckRoutes';

// A database of its own, flushed before each test. Test files run in parallel.
const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), db: 9 });
const decks = new DeckService(redis);
const deck = { title: 'Office party', prompts: ['Why _?'], answers: ['<img src=x onerror=alert(1)>', 'Salt & vinegar'] };
const MISSING = '/api/decks/0123456789abcdef';

const appAs = (role: 'user' | 'moderator' = 'user') => {
	const app = express();
	app.use('/api/decks', deckBodyParser);
	app.use(express.json());
	app.use((req, _res, next) => { req.session = { id: 's1', role } as any; next(); });
	app.use('/api/decks', createDeckRouter(decks));
	return app;
};
const player = request(appAs());
const moderator = request(appAs('moderator'));
const create = async () => (await player.post('/api/decks').send(deck)).body as { id: string; editKey: string };

beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => {
	await redis.flushdb();
	await redis.quit();
});

describe('creating and reading', () => {
	it('saves a deck and serves it back as typed, with no trace of the key', async () => {
		const created = await player.post('/api/decks').send(deck);
		expect(created.status).toBe(201);
		expect(Object.keys(created.body)).toEqual(['id', 'editKey']);

		const res = await player.get(`/api/decks/${created.body.id}`);
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject(deck);
		expect(res.text).not.toContain('editKey');
	});

	it('explains what is wrong with a deck', async () => {
		const res = await player.post('/api/decks').send({ ...deck, answers: ['x'.repeat(120)] });
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: 'Answer 1 is too long (120 of 112 characters)' });
		expect((await player.post('/api/decks')).status).toBe(400);
	});

	it.each(['*', '__proto__', '..%2Fx', '0123456789abcdef'])('answers 404 for the id %s', async id => {
		expect((await player.get(`/api/decks/${id}`)).status).toBe(404);
	});
});

describe('request bodies', () => {
	it('accepts a full deck in a wide script', async () => {
		const answers = Array.from({ length: 300 }, (_, i) => `${i}`.padStart(3, '0') + '漢'.repeat(109));
		const big = { title: 'x', prompts: [], answers };
		expect(Buffer.byteLength(JSON.stringify({ ...big, editKey: 'x'.repeat(22) }))).toBeGreaterThan(99_000);
		expect((await player.post('/api/decks').send(big)).status).toBe(201);
	});

	it('answers in JSON, logging nothing, when a body is too big or malformed', async () => {
		const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
		const big = await player.post('/api/decks').send({ title: 'x'.repeat(600_000) });
		expect([big.status, big.body]).toEqual([413, { error: 'That deck is too big' }]);
		const bad = await player.post('/api/decks').type('json').send('{"editKey":secret}');
		expect([bad.status, bad.body]).toEqual([400, { error: "That request couldn't be read" }]);
		expect(printed).not.toHaveBeenCalled();
		printed.mockRestore();
	});
});

describe('editing and deleting', () => {
	it('needs the edit key', async () => {
		const { id, editKey } = await create();
		const edited = { ...deck, title: 'Edited' };
		for (const key of [undefined, null, 'wrong', { $ne: '' }]) {
			expect((await player.post(`/api/decks/${id}`).send({ ...edited, editKey: key })).status).toBe(403);
			expect((await player.post(`/api/decks/${id}/delete`).send({ editKey: key })).status).toBe(403);
		}
		expect((await player.post(`/api/decks/${id}`).send({ ...edited, editKey })).status).toBe(200);
		expect((await player.get(`/api/decks/${id}`)).body.title).toBe('Edited');
		expect((await player.post(`/api/decks/${id}/delete`).send({ editKey })).status).toBe(200);
		expect((await player.get(`/api/decks/${id}`)).status).toBe(404);
	});

	it('checks an edit like a new deck, and keeps the old one if it fails', async () => {
		const { id, editKey } = await create();
		expect((await player.post(`/api/decks/${id}`).send({ ...deck, title: '', editKey })).status).toBe(400);
		expect((await player.get(`/api/decks/${id}`)).body.title).toBe(deck.title);
	});

	it('answers 404 for a missing deck', async () => {
		expect((await player.post(MISSING).send({ ...deck, editKey: 'x' })).status).toBe(404);
		expect((await player.post(`${MISSING}/delete`).send({ editKey: 'x' })).status).toBe(404);
	});
});

describe('reporting and moderating', () => {
	it('shows reports to moderators only', async () => {
		const { id } = await create();
		expect((await player.post(`/api/decks/${id}/report`).send({ reason: 'personal_info', details: 'names me' })).status).toBe(202);
		expect((await player.get('/api/decks/reported')).status).toBe(403);

		const res = await moderator.get('/api/decks/reported');
		expect(res.body.decks).toHaveLength(1);
		expect(res.body.decks[0]).toMatchObject({ deck: { id }, reportCount: 1, reports: [{ reason: 'personal_info', details: 'names me' }] });
		expect(res.text).not.toContain('editKey');
	});

	it('refuses a bad report or a missing deck', async () => {
		const { id } = await create();
		expect((await player.post(`/api/decks/${id}/report`).send({ reason: 'boring' })).status).toBe(400);
		expect((await player.post(`${MISSING}/report`).send({ reason: 'other' })).status).toBe(404);
	});

	it('lets only moderators take a deck down', async () => {
		const { id, editKey } = await create();
		expect((await player.post(`/api/decks/${id}/moderate`).send({ action: 'remove' })).status).toBe(403);
		expect((await player.get(`/api/decks/${id}`)).status).toBe(200);

		expect((await moderator.post(`/api/decks/${id}/moderate`).send({ action: 'remove' })).status).toBe(200);
		expect((await player.get(`/api/decks/${id}`)).status).toBe(404);
		expect((await player.post(`/api/decks/${id}`).send({ ...deck, editKey })).status).toBe(404);
	});

	it('dismisses reports, and refuses other actions and missing decks', async () => {
		const { id } = await create();
		await player.post(`/api/decks/${id}/report`).send({ reason: 'other' });
		expect((await moderator.post(`/api/decks/${id}/moderate`).send({ action: 'dismiss' })).status).toBe(200);
		expect((await moderator.get('/api/decks/reported')).body.decks).toEqual([]);
		expect((await player.get(`/api/decks/${id}`)).status).toBe(200);
		expect((await moderator.post(`/api/decks/${id}/moderate`).send({ action: 'explode' })).status).toBe(400);
		expect((await moderator.post(`/api/decks/${id}/moderate`)).status).toBe(400);
		expect((await moderator.post(`${MISSING}/moderate`).send({ action: 'remove' })).status).toBe(404);
	});
});

it('never logs the edit key or card text', async () => {
	const info = vi.spyOn(logger, 'info').mockImplementation(() => logger);
	const { id, editKey } = await create();
	await player.post(`/api/decks/${id}`).send({ ...deck, editKey });
	await player.post(`/api/decks/${id}/report`).send({ reason: 'other', details: 'private detail' });
	const logged = JSON.stringify(info.mock.calls);
	info.mockRestore();
	expect(logged).toContain(id);
	for (const secret of [editKey, 'Salt & vinegar', 'private detail']) expect(logged).not.toContain(secret);
});

it('answers 500 without details when Redis fails', async () => {
	const error = vi.spyOn(logger, 'error').mockImplementation(() => logger);
	const get = vi.spyOn(decks, 'get').mockRejectedValueOnce(new Error('connection lost'));
	const res = await player.get(MISSING);
	expect(res.status).toBe(500);
	expect(res.body).toEqual({ error: 'Could not load the deck. Try again.' });
	expect(error).toHaveBeenCalled();
	get.mockRestore();
	error.mockRestore();
});

it('allows 10 new decks an hour, not counting refused ones', async () => {
	const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
	const app = express();
	app.post('/', createDeckRateLimiter('creation', { skipInTest: false }), (req, res) => { res.sendStatus(req.query.bad ? 400 : 201); });
	for (let i = 0; i < 12; i++) expect((await request(app).post('/?bad=1')).status).toBe(400);
	for (let i = 0; i < 10; i++) expect((await request(app).post('/')).status).toBe(201);
	const res = await request(app).post('/');
	expect(res.status).toBe(429);
	expect(res.body).toEqual({ error: 'Too many new decks. Try again in an hour.' });
	warn.mockRestore();
});
