import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG } from '@/types';
import { HOUSE_RULES, WINNER_MODES } from '@/utils/gameConfig';
import GameRulesScreen from './GameRulesScreen';

describe('GameRulesScreen', () => {
	it('describes every rule a party can turn on', () => {
		const described = [...WINNER_MODES.map(m => m.mode), ...HOUSE_RULES.map(r => r.name)];
		expect(described.sort()).toEqual(['czar', ...Object.keys(DEFAULT_GAME_CONFIG.enabledRules)].sort());

		render(<MemoryRouter><GameRulesScreen /></MemoryRouter>);
		for (const { label, description } of [...WINNER_MODES, ...HOUSE_RULES]) {
			expect(screen.getByText(`${label}:`).closest('li')).toHaveTextContent(`${label}: ${description}`);
		}
	});

	it('links the defaults to the settings that change them', () => {
		const { container } = render(<MemoryRouter><GameRulesScreen /></MemoryRouter>);
		const target = screen.getByRole('link', { name: 'game settings' }).getAttribute('href') as string;
		expect(container.querySelector(target)).toHaveTextContent('Game Settings');
	});
});
