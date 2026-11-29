import { DEFAULT_GAME_CONFIG, GameConfig } from '@/models/types';
import logger from '@/utils/logger';

/**
 * God is Dead, Survival of the Fittest and the default Card Czar each decide the
 * winner differently, so only one can be active. With both judge-less modes on,
 * rounds entered elimination voting while votes were routed to God is Dead, which
 * rejected every vote and softlocked the party.
 *
 * Precedence when a client sends conflicting rules: God is Dead, then Survival of
 * the Fittest. Serious Business is always turned off: it has no implementation.
 */
export const normalizeGameConfig = (config: GameConfig | undefined, partyCode?: string): GameConfig => {
	if (!config) {
		return DEFAULT_GAME_CONFIG;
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
	// Serious Business isn't implemented (nothing reads it) and isn't offered in settings,
	// so it's always off until it has a defined rule.
	rules.seriousBusiness = false;

	const changed = (Object.keys(rules) as (keyof typeof rules)[]).filter((rule) => rules[rule] !== requested[rule]);
	if (changed.length > 0) {
		logger.warn('House rules turned off', { partyCode, turnedOff: changed });
	}

	return { ...config, enabledRules: rules };
};
