import { DEFAULT_GAME_CONFIG, GAME_TYPES, GameConfig, GameType } from '@/models/types';
import { parseCardRules } from '@/games/crazyEights/rules';
import { isDeckID } from '@/services/deckService';
import logger from '@/utils/logger';

// Every pack a party can deal. Base is always in; the rest are optional add-ons. Pack names
// become Redis keys (cards:official:{pack}:{type}), so only names on this list are accepted.
// Community deals approved player cards (see CardService.getCommunityCards).
export const BASE_PACK = 'Base';
export const ADD_ON_PACKS = ['CAHe1', 'CAHe2', 'CAHe3', 'CAHgrognards', 'CAHweeaboo', 'CAHxmas', 'NSFH', 'NEIndy', 'Image1', 'Community'] as const;

// Base first, then the chosen add-ons in a fixed order, each once. Anything else is dropped.
export const normalizePacks = (packs: unknown): string[] => {
	const chosen = new Set(Array.isArray(packs) ? packs : []);
	return [BASE_PACK, ...ADD_ON_PACKS.filter(pack => chosen.has(pack))];
};

export const isGameType = (game: unknown): game is GameType => GAME_TYPES.includes(game as GameType);

/**
 * God is Dead, Survival of the Fittest and the default Card Czar each decide the
 * winner differently, so only one can be active. With both judge-less modes on,
 * rounds entered elimination voting while votes were routed to God is Dead, which
 * rejected every vote and softlocked the party.
 *
 * Precedence when a client sends conflicting rules: God is Dead, then Survival of
 * the Fittest. Serious Business needs a judge to rank answers, so either judge-less
 * mode turns it off.
 */
export const normalizeGameConfig = (config: GameConfig | undefined, partyCode?: string): GameConfig => {
	if (!config) {
		return { ...DEFAULT_GAME_CONFIG, packs: [BASE_PACK] };
	}

	// enabledRules comes straight from the joinParty payload: fill in missing rules and
	// treat anything but `true` as off, so a value like "false" can't switch a mode on.
	const sent = (config.enabledRules ?? {}) as Partial<Record<keyof GameConfig['enabledRules'], unknown>>;
	const rules = { ...DEFAULT_GAME_CONFIG.enabledRules };
	for (const rule of Object.keys(rules) as (keyof typeof rules)[]) {
		rules[rule] = sent[rule] === true;
	}
	const requested = { ...rules };

	if (rules.godIsDead) {
		rules.survivalOfTheFittest = false;
	}
	if (rules.godIsDead || rules.survivalOfTheFittest) {
		rules.seriousBusiness = false;
	}

	const changed = (Object.keys(rules) as (keyof typeof rules)[]).filter((rule) => rules[rule] !== requested[rule]);
	if (changed.length > 0) {
		logger.warn('House rules turned off', { partyCode, turnedOff: changed });
	}

	const deckID = isDeckID(config.deckID) ? config.deckID : undefined;
	const deckOnly = deckID !== undefined && config.deckOnly === true;

	const game = isGameType(config.game) ? config.game : DEFAULT_GAME_CONFIG.game;

	return {
		...config,
		game,
		winningScore: wholeNumberIn(config.winningScore, 1, 50, DEFAULT_GAME_CONFIG.winningScore),
		handSize: wholeNumberIn(config.handSize, 5, 20, DEFAULT_GAME_CONFIG.handSize),
		// null is an explicit "No Timer"; anything else that isn't a sane length gets the server default.
		roundTimer: config.roundTimer === null ? null : wholeNumberIn(config.roundTimer, 10, 600, undefined),
		enabledRules: rules,
		packs: deckOnly ? [] : normalizePacks(config.packs),
		deckID,
		deckOnly: deckOnly || undefined,
		cardRules: game === 'crazyEights' ? parseCardRules(config.cardRules) : undefined,
	};
};

// The same limits the settings screen uses. Out-of-range numbers are clamped; anything
// that isn't a number (a string, NaN, Infinity) falls back.
function wholeNumberIn<T extends number | undefined>(value: unknown, min: number, max: number, fallback: T): number | T {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.round(value)));
}
