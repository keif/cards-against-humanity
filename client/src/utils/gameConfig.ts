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

// Rule names and descriptions, shared by the settings screen and the Game Rules page.
export const WINNER_MODES: { mode: WinnerMode; label: string; description: string }[] = [
	{
		mode: 'czar',
		label: 'Card Czar picks',
		description: 'Standard play. The judge role rotates, and the judge picks the winning card.'
	},
	{
		mode: 'seriousBusiness',
		label: 'Serious Business',
		description: 'The judge ranks the top three cards: 3 points for first, 2 for second, 1 for third. Points pile up faster, so consider raising the Winning Score.'
	},
	{
		mode: 'godIsDead',
		label: 'God is Dead',
		description: 'Play with no Card Czar. Each player picks their favorite card. Most votes wins.'
	},
	{
		mode: 'survivalOfTheFittest',
		label: 'Survival of the Fittest',
		description: 'Play with no Card Czar. Players vote out one answer at a time. The last one standing wins.'
	}
];

export const HOUSE_RULES: { name: Exclude<keyof GameConfig['enabledRules'], WinnerMode>; label: string; description: string }[] = [
	{
		name: 'rebootingTheUniverse',
		label: 'Rebooting the Universe',
		description: 'While choosing an answer, players may trade in a point to return their entire hand and draw a new one.'
	},
	{
		name: 'packingHeat',
		label: 'Packing Heat',
		description: 'Before playing a multi-choice card (Pick 2, Pick 3, etc.), all players (except the Card Czar, duh) draw an extra card for more options.'
	},
	{
		name: 'happyEnding',
		label: 'Happy Ending',
		description: 'Any player can end the game with a final "Make a Haiku" round, played with three cards. The haiku doesn\'t need 5-7-5 format but should be read dramatically!'
	},
	{
		name: 'neverHaveIEver',
		label: 'Never Have I Ever',
		description: 'While choosing an answer, players may swap cards they don\'t understand for new ones, but everyone is told which.'
	}
];
