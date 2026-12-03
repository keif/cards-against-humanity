import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import logger from '@/utils/logger';
import { createPartyRouter } from './partyRoutes';

const appWith = (createPartyCode: () => string) => {
	const app = express();
	app.use('/api/party', createPartyRouter(createPartyCode));
	return app;
};

describe('POST /api/party', () => {
	it('returns a freshly reserved code', async () => {
		const res = await request(appWith(() => 'k7qxmz')).post('/api/party');
		expect(res.status).toBe(201);
		expect(res.body).toEqual({ partyCode: 'k7qxmz' });
	});

	it('makes a new code on every call', async () => {
		const create = vi.fn().mockReturnValueOnce('aaaaaa').mockReturnValueOnce('bbbbbb');
		const app = appWith(create);
		expect((await request(app).post('/api/party')).body.partyCode).toBe('aaaaaa');
		expect((await request(app).post('/api/party')).body.partyCode).toBe('bbbbbb');
	});

	it('answers 503 and logs when no free code can be found', async () => {
		const error = vi.spyOn(logger, 'error').mockImplementation(() => logger);
		const res = await request(appWith(() => { throw new Error('Could not find a free party code'); })).post('/api/party');
		expect(res.status).toBe(503);
		expect(res.body).toEqual({ error: 'Could not start a party, try again' });
		expect(error).toHaveBeenCalledWith('Could not create a party code', { error: 'Could not find a free party code' });
		error.mockRestore();
	});

	it('only accepts POST', async () => {
		expect((await request(appWith(() => 'k7qxmz')).get('/api/party')).status).toBe(404);
	});
});
