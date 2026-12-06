import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/types';
import { getWinnerMode, setWinnerMode } from './gameConfig';

const withRules = (rules: Partial<GameConfig['enabledRules']>): GameConfig => ({
	...DEFAULT_GAME_CONFIG,
	enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, ...rules },
});

describe('getWinnerMode', () => {
	it('defaults to the Card Czar', () => {
		expect(getWinnerMode(DEFAULT_GAME_CONFIG.enabledRules)).toBe('czar');
	});

	it('reads each judge-less mode', () => {
		expect(getWinnerMode(withRules({ godIsDead: true }).enabledRules)).toBe('godIsDead');
		expect(getWinnerMode(withRules({ survivalOfTheFittest: true }).enabledRules)).toBe('survivalOfTheFittest');
	});

	it('reads Serious Business, giving way to either judge-less mode like the server', () => {
		expect(getWinnerMode(withRules({ seriousBusiness: true }).enabledRules)).toBe('seriousBusiness');
		expect(getWinnerMode(withRules({ seriousBusiness: true, survivalOfTheFittest: true }).enabledRules)).toBe('survivalOfTheFittest');
	});

	it('picks God is Dead when a config has both, matching the server', () => {
		expect(getWinnerMode(withRules({ godIsDead: true, survivalOfTheFittest: true }).enabledRules)).toBe('godIsDead');
	});
});

describe('setWinnerMode', () => {
	it('turns on exactly one mode', () => {
		const { enabledRules } = setWinnerMode(withRules({ godIsDead: true }), 'survivalOfTheFittest');
		expect(enabledRules.godIsDead).toBe(false);
		expect(enabledRules.survivalOfTheFittest).toBe(true);
	});

	it('turns Serious Business on only as its own mode', () => {
		const serious = setWinnerMode(withRules({ godIsDead: true }), 'seriousBusiness').enabledRules;
		expect(serious).toMatchObject({ seriousBusiness: true, godIsDead: false, survivalOfTheFittest: false });
		expect(setWinnerMode(withRules({ seriousBusiness: true }), 'godIsDead').enabledRules.seriousBusiness).toBe(false);
		expect(setWinnerMode(withRules({ seriousBusiness: true }), 'czar').enabledRules.seriousBusiness).toBe(false);
	});

	it('leaves the other rules and settings alone', () => {
		const config = { ...withRules({ neverHaveIEver: true, happyEnding: true }), winningScore: 7 };
		const result = setWinnerMode(config, 'godIsDead');
		expect(result.enabledRules.neverHaveIEver).toBe(true);
		expect(result.enabledRules.happyEnding).toBe(true);
		expect(result.winningScore).toBe(7);
	});
});
