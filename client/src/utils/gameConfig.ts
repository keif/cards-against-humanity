import { GameConfig } from '@/types';

/**
 * How a round's winner is picked. Only one can be active: combining God is Dead and
 * Survival of the Fittest softlocked rounds, and Serious Business needs a judge to rank
 * (the server enforces the same rules in server/src/utils/gameConfig.ts).
 */
export type WinnerMode = 'czar' | 'seriousBusiness' | 'godIsDead' | 'survivalOfTheFittest';

// Same precedence as the server: God is Dead, then Survival of the Fittest, then Serious Business.
export const getWinnerMode = (rules: GameConfig['enabledRules']): WinnerMode => {
	if (rules.godIsDead) return 'godIsDead';
	if (rules.survivalOfTheFittest) return 'survivalOfTheFittest';
	if (rules.seriousBusiness) return 'seriousBusiness';
	return 'czar';
};

export const setWinnerMode = (config: GameConfig, mode: WinnerMode): GameConfig => ({
	...config,
	enabledRules: {
		...config.enabledRules,
		godIsDead: mode === 'godIsDead',
		survivalOfTheFittest: mode === 'survivalOfTheFittest',
		seriousBusiness: mode === 'seriousBusiness',
	},
});
