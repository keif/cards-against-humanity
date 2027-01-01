import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import { DEFAULT_RULES } from '@/games/crazyEights/rules';
import logger from '@/utils/logger';
import fs from 'fs';
import path from 'path';
import cards from '@/data/cards';
import { ADD_ON_PACKS, BASE_PACK, normalizeGameConfig, normalizePacks } from './gameConfig';

const withRules = (rules: Partial<GameConfig['enabledRules']>): GameConfig => ({
	...DEFAULT_GAME_CONFIG,
	enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
});

describe('normalizeGameConfig', () => {
	afterEach(() => vi.restoreAllMocks());

	it('returns the defaults when no config is sent', () => {
		expect(normalizeGameConfig(undefined)).toEqual({ ...DEFAULT_GAME_CONFIG, packs: ['Base'] });
	});

	it('keeps God is Dead and drops Survival of the Fittest when both are on', () => {
		const { enabledRules } = normalizeGameConfig(withRules({ godIsDead: true, survivalOfTheFittest: true }));
		expect(enabledRules.godIsDead).toBe(true);
		expect(enabledRules.survivalOfTheFittest).toBe(false);
	});

	it('keeps Serious Business on when a judge decides rounds', () => {
		expect(normalizeGameConfig(withRules({ seriousBusiness: true })).enabledRules.seriousBusiness).toBe(true);
	});

	it('turns Serious Business off with either judge-less mode, since there is no judge to rank', () => {
		expect(normalizeGameConfig(withRules({ godIsDead: true, seriousBusiness: true })).enabledRules.seriousBusiness).toBe(false);
		expect(normalizeGameConfig(withRules({ survivalOfTheFittest: true, seriousBusiness: true })).enabledRules.seriousBusiness).toBe(false);
	});

	it('only accepts a literal true for Serious Business', () => {
		const sent = withRules({});
		(sent.enabledRules as Record<string, unknown>).seriousBusiness = 'true';
		expect(normalizeGameConfig(sent).enabledRules.seriousBusiness).toBe(false);
	});

	it('checks card rules for Crazy Eights, and drops them for other games', () => {
		const sent = { ...DEFAULT_GAME_CONFIG, cardRules: { powers: { 9: 'wild' }, maxDraws: 99, extra: true } } as unknown as GameConfig;
		expect(normalizeGameConfig({ ...sent, game: 'crazyEights' }).cardRules).toEqual({ powers: { 9: 'wild' }, maxDraws: 5, playTo: 100 });
		expect(normalizeGameConfig({ ...DEFAULT_GAME_CONFIG, game: 'crazyEights' }).cardRules).toEqual(DEFAULT_RULES);
		expect(normalizeGameConfig(sent).cardRules).toBeUndefined();
		expect(normalizeGameConfig({ ...sent, game: 'goFish' }).cardRules).toBeUndefined();
	});

	it('leaves the other rules and settings alone', () => {
		const config = { ...withRules({ godIsDead: true, survivalOfTheFittest: true, neverHaveIEver: true, happyEnding: true }), winningScore: 7, handSize: 12 };
		const result = normalizeGameConfig(config);
		expect(result.enabledRules.neverHaveIEver).toBe(true);
		expect(result.enabledRules.happyEnding).toBe(true);
		expect(result.winningScore).toBe(7);
		expect(result.handSize).toBe(12);
	});

	it('fills in rules a client left out', () => {
		const partial = { ...DEFAULT_GAME_CONFIG, enabledRules: { godIsDead: true } } as unknown as GameConfig;
		const { enabledRules } = normalizeGameConfig(partial);
		expect(enabledRules.godIsDead).toBe(true);
		expect(enabledRules.survivalOfTheFittest).toBe(false);
		expect(enabledRules.neverHaveIEver).toBe(false);
	});

	it('treats anything but true as off, and drops unknown keys', () => {
		const tampered = {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { godIsDead: 'false', survivalOfTheFittest: 1, neverHaveIEver: true, injected: true },
		} as unknown as GameConfig;
		const { enabledRules } = normalizeGameConfig(tampered);
		expect(enabledRules.godIsDead).toBe(false);
		expect(enabledRules.survivalOfTheFittest).toBe(false);
		expect(enabledRules.neverHaveIEver).toBe(true);
		expect(enabledRules).not.toHaveProperty('injected');
	});

	it('handles a config with no enabledRules at all', () => {
		const bare = { winningScore: 10, handSize: 10 } as unknown as GameConfig;
		expect(normalizeGameConfig(bare).enabledRules).toEqual(DEFAULT_GAME_CONFIG.enabledRules);
	});

	it('logs which rules it turned off, and stays quiet when nothing conflicts', () => {
		const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
		normalizeGameConfig(withRules({ godIsDead: true, survivalOfTheFittest: true, seriousBusiness: true }), 'p1');
		expect(warn).toHaveBeenCalledWith('House rules turned off', { partyCode: 'p1', turnedOff: ['survivalOfTheFittest', 'seriousBusiness'] });

		warn.mockClear();
		normalizeGameConfig(withRules({ survivalOfTheFittest: true }), 'p1');
		expect(warn).not.toHaveBeenCalled();
	});
});

describe('normalizeGameConfig numeric settings', () => {
	const normalize = (overrides: Record<string, unknown>) =>
		normalizeGameConfig({ ...DEFAULT_GAME_CONFIG, ...overrides } as GameConfig);

	it('keeps values inside the settings-screen limits', () => {
		expect(normalize({ winningScore: 7, handSize: 12, roundTimer: 90 })).toMatchObject({ winningScore: 7, handSize: 12, roundTimer: 90 });
	});

	it('clamps out-of-range numbers', () => {
		expect(normalize({ winningScore: 0, handSize: 500, roundTimer: 1 })).toMatchObject({ winningScore: 1, handSize: 20, roundTimer: 10 });
		expect(normalize({ winningScore: 9999, handSize: -3, roundTimer: 86400 })).toMatchObject({ winningScore: 50, handSize: 5, roundTimer: 600 });
	});

	it('falls back to defaults for anything that is not a finite number', () => {
		for (const bad of ['10', null, NaN, Infinity, {}, undefined]) {
			const config = normalize({ winningScore: bad, handSize: bad });
			expect(config.winningScore).toBe(DEFAULT_GAME_CONFIG.winningScore);
			expect(config.handSize).toBe(DEFAULT_GAME_CONFIG.handSize);
		}
	});

	it('keeps an explicit No Timer (null) and drops an invalid timer to the server default', () => {
		expect(normalize({ roundTimer: null }).roundTimer).toBeNull();
		expect(normalize({ roundTimer: '30; DROP TABLE' }).roundTimer).toBeUndefined();
		expect(normalize({ roundTimer: undefined }).roundTimer).toBeUndefined();
	});
});

describe('normalizePacks', () => {
	it('always deals Base, even when nothing is chosen', () => {
		expect(normalizePacks(undefined)).toEqual(['Base']);
		expect(normalizePacks(null)).toEqual(['Base']);
		expect(normalizePacks([])).toEqual(['Base']);
	});

	it('keeps chosen add-ons once each, in a fixed order after Base', () => {
		expect(normalizePacks(['NSFH', 'CAHe1', 'NSFH', 'Base'])).toEqual(['Base', 'CAHe1', 'NSFH']);
	});

	it('accepts the Community pack, last', () => {
		expect(normalizePacks(['Community', 'CAHe1'])).toEqual(['Base', 'CAHe1', 'Community']);
		expect(normalizePacks(['community', 'Community:A'])).toEqual(['Base']);
	});

	it('drops anything that is not a known pack, so client input never becomes a Redis key', () => {
		expect(normalizePacks(['CAHe1', 'Base:A', '*', '../Base', 'cards:official:Base:Q', 'nsfh', '', 42, { pack: 'NSFH' }, null]))
			.toEqual(['Base', 'CAHe1']);
		expect(normalizePacks('NSFH')).toEqual(['Base']);
		expect(normalizePacks({ 0: 'NSFH', length: 1 })).toEqual(['Base']);
	});

	it('is applied by normalizeGameConfig', () => {
		expect(normalizeGameConfig({ ...DEFAULT_GAME_CONFIG, packs: ['CAHxmas', 'bogus'] }).packs).toEqual(['Base', 'CAHxmas']);
		expect(normalizeGameConfig({ ...DEFAULT_GAME_CONFIG }).packs).toEqual(['Base']);
	});
});

describe('client CARD_PACKS', () => {
	// The picker's list and card counts are written into the client by hand; keep them honest.
	const source = fs.readFileSync(path.join(__dirname, '../../../client/src/constants/constants.ts'), 'utf8');
	const entries = [...source.matchAll(/\{ id: '([^']+)', name: '[^']+', answers: (\d+), prompts: (\d+) \}/g)]
		.map(([, id, answers, prompts]) => ({ id, answers: Number(answers), prompts: Number(prompts) }));

	it('lists the same packs as the server, in the same order', () => {
		// Community has a live count instead of a CARD_PACKS entry.
		expect(entries.map(e => e.id)).toEqual([BASE_PACK, ...ADD_ON_PACKS.filter(p => p !== 'Community')]);
	});

	it('shows the real number of answers and prompts in each pack', () => {
		for (const entry of entries) {
			const inPack = cards.filter(c => c.expansion === entry.id);
			expect({ id: entry.id, answers: entry.answers, prompts: entry.prompts }).toEqual({
				id: entry.id,
				answers: inPack.filter(c => c.cardType === 'A').length,
				prompts: inPack.filter(c => c.cardType === 'Q').length,
			});
		}
	});
});

describe('normalizeGameConfig: player-made decks', () => {
	const deckID = '0123456789abcdef';
	const send = (sent: Record<string, unknown>) => normalizeGameConfig({ ...DEFAULT_GAME_CONFIG, packs: ['NSFH'], ...sent } as GameConfig);

	it('deals a deck along with the packs, or on its own with none', () => {
		expect(send({ deckID })).toMatchObject({ deckID, packs: ['Base', 'NSFH'] });
		expect(send({ deckID }).deckOnly).toBeUndefined();
		expect(send({ deckID, deckOnly: true })).toMatchObject({ deckID, deckOnly: true, packs: [] });
	});

	it('gives the same result when run again on a saved game', () => {
		const once = send({ deckID, deckOnly: true });
		expect(normalizeGameConfig(once)).toEqual(once);
	});

	it.each([null, '', 5, '*', '../x', '0123456789ABCDEF', [deckID], { id: deckID }])('drops the bad deck id %j, and deckOnly with it', bad => {
		const result = send({ deckID: bad, deckOnly: true });
		expect(result.deckID).toBeUndefined();
		expect(result.deckOnly).toBeUndefined();
		expect(result.packs).toEqual(['Base', 'NSFH']);
	});

	it.each(['true', 1, {}, null])('treats deckOnly %j as off', deckOnly => {
		expect(send({ deckID, deckOnly }).deckOnly).toBeUndefined();
	});
});
