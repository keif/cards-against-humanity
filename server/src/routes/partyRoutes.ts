import { Router } from 'express';
import logger from '@/utils/logger';

export const createPartyRouter = (createPartyCode: () => string): Router => {
	const router = Router();

	// POST /api/party: reserve a fresh party code for a new host.
	router.post('/', (_req, res) => {
		try {
			res.status(201).json({ partyCode: createPartyCode() });
		} catch (error) {
			logger.error('Could not create a party code', { error: error instanceof Error ? error.message : String(error) });
			res.status(503).json({ error: 'Could not start a party, try again' });
		}
	});

	return router;
};
