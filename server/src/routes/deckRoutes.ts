import express, { ErrorRequestHandler, Request, RequestHandler, Response, Router } from 'express';
import { requireModerator } from '@/middleware/auth';
import { createDeckRateLimiter } from '@/middleware/rateLimiter';
import type { DeckChange, DeckService } from '@/services/deckService';
import { parseDeckInput, parseDeckReport } from '@/utils/deckInput';
import logger from '@/utils/logger';

const NOT_FOUND = { error: 'No deck here. It may have expired or been removed.' };

// Express would log the parser's error, which can quote the body, and answer with an HTML page.
const onBadBody: ErrorRequestHandler = (error, _req, res, _next) => {
	const tooBig = error.type === 'entity.too.large';
	res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That deck is too big' : "That request couldn't be read" });
};

// Mounted ahead of the app's own parser: a full deck in a script like Japanese outgrows its 100 KB.
export const deckBodyParser: (RequestHandler | ErrorRequestHandler)[] = [express.json({ limit: '500kb' }), onBadBody];

// Deck text, request bodies and edit keys must never be logged.
export const createDeckRouter = (decks: DeckService): Router => {
	const router = Router();

	const handle = (failure: string, handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
		async (req, res) => {
			try {
				await handler(req, res);
			} catch (error) {
				logger.error(failure, { error: error instanceof Error ? error.message : String(error) });
				res.status(500).json({ error: `${failure}. Try again.` });
			}
		};

	const sendChange = (res: Response, change: DeckChange) => {
		if (change === 'missing') return res.status(404).json(NOT_FOUND);
		if (change === 'wrong-key') return res.status(403).json({ error: "This link can't edit the deck" });
		return res.json({ success: true });
	};

	// POST /api/decks: save a new deck. The only response that carries the edit key.
	router.post('/', createDeckRateLimiter('creation'), handle('Could not save the deck', async (req, res) => {
		const input = parseDeckInput(req.body);
		if (!input.value) return res.status(400).json({ error: input.error });
		const created = await decks.create(input.value);
		logger.info('Deck created', { deckID: created.id, prompts: input.value.prompts.length, answers: input.value.answers.length });
		res.status(201).json(created);
	}));

	// GET /api/decks/reported: before /:id, or it would be read as a deck id.
	router.get('/reported', requireModerator, handle('Could not load reported decks', async (_req, res) => {
		res.json({ decks: await decks.listReported() });
	}));

	router.get('/:id', handle('Could not load the deck', async (req, res) => {
		const deck = await decks.get(req.params.id);
		if (!deck) return res.status(404).json(NOT_FOUND);
		res.json(deck);
	}));

	router.post('/:id', handle('Could not save the deck', async (req, res) => {
		const input = parseDeckInput(req.body);
		if (!input.value) return res.status(400).json({ error: input.error });
		sendChange(res, await decks.update(req.params.id, req.body.editKey, input.value));
	}));

	router.post('/:id/delete', handle('Could not delete the deck', async (req, res) => {
		sendChange(res, await decks.delete(req.params.id, req.body?.editKey));
	}));

	router.post('/:id/report', createDeckRateLimiter('report'), handle('Could not send the report', async (req, res) => {
		const report = parseDeckReport(req.body);
		if (!report.value) return res.status(400).json({ error: report.error });
		if (!await decks.report(req.params.id, report.value)) return res.status(404).json(NOT_FOUND);
		logger.info('Deck reported', { deckID: req.params.id, reason: report.value.reason });
		res.status(202).json({ success: true });
	}));

	// POST /api/decks/:id/moderate: take a deck down, or clear its reports and keep it.
	router.post('/:id/moderate', requireModerator, handle('Could not moderate the deck', async (req, res) => {
		const { id } = req.params;
		const action = req.body?.action;
		if (action !== 'remove' && action !== 'dismiss') {
			return res.status(400).json({ error: 'Action must be remove or dismiss' });
		}
		if (!await decks.get(id)) return res.status(404).json(NOT_FOUND);
		if (action === 'remove') await decks.remove(id);
		else await decks.dismiss(id);
		logger.info('Deck moderated', { deckID: id, action, sessionId: req.session.id });
		res.json({ success: true });
	}));

	return router;
};
