import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/types';
import GameConfigModal from './GameConfigModal';

const renderModal = (initialConfig: GameConfig = DEFAULT_GAME_CONFIG) => {
	const onSave = vi.fn();
	render(<GameConfigModal isOpen onClose={vi.fn()} onSave={onSave} initialConfig={initialConfig} />);
	return onSave;
};

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

describe('GameConfigModal winner mode', () => {
	it('offers the three winner modes as one choice, with the Card Czar selected by default', () => {
		renderModal();
		expect(screen.getByRole('group', { name: 'How the winner is picked' })).toBeInTheDocument();
		expect(screen.getAllByRole('radio')).toHaveLength(3);
		expect(screen.getByRole('radio', { name: /Card Czar picks/ })).toBeChecked();
		// No longer offered as independent checkboxes.
		expect(screen.queryByRole('checkbox', { name: /God is Dead/ })).toBeNull();
		expect(screen.queryByRole('checkbox', { name: /Survival of the Fittest/ })).toBeNull();
	});

	it('saves only one judge-less mode even after switching between them', async () => {
		const onSave = renderModal();
		await userEvent.click(screen.getByRole('radio', { name: /God is Dead/ }));
		await userEvent.click(screen.getByRole('radio', { name: /Survival of the Fittest/ }));
		await save();
		const saved: GameConfig = onSave.mock.calls[0][0];
		expect(saved.enabledRules.godIsDead).toBe(false);
		expect(saved.enabledRules.survivalOfTheFittest).toBe(true);
	});

	it('no longer offers Serious Business, and saves it off even if a saved config had it on', async () => {
		const onSave = renderModal({ ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, seriousBusiness: true } });
		expect(screen.queryByRole('checkbox', { name: /Serious Business/ })).toBeNull();
		expect(screen.getAllByRole('checkbox')).toHaveLength(4);
		await save();
		expect(onSave.mock.calls[0][0].enabledRules.seriousBusiness).toBe(false);
	});

	it('cleans up a saved config that has both judge-less modes on', async () => {
		const conflicting = {
			...DEFAULT_GAME_CONFIG,
			enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, godIsDead: true, survivalOfTheFittest: true, seriousBusiness: true },
		};
		const onSave = renderModal(conflicting);
		expect(screen.getByRole('radio', { name: /God is Dead/ })).toBeChecked();
		await save();
		const saved: GameConfig = onSave.mock.calls[0][0];
		expect(saved.enabledRules).toMatchObject({ godIsDead: true, survivalOfTheFittest: false, seriousBusiness: false });
	});

	it('keeps the other house rules as independent checkboxes', async () => {
		const onSave = renderModal();
		await userEvent.click(screen.getByRole('checkbox', { name: /Never Have I Ever/ }));
		await userEvent.click(screen.getByRole('radio', { name: /Survival of the Fittest/ }));
		await save();
		expect(onSave.mock.calls[0][0].enabledRules.neverHaveIEver).toBe(true);
	});
});

describe('GameConfigModal basic settings', () => {
	it('labels the sliders and the timer so screen readers can name them', () => {
		renderModal();
		expect(screen.getByRole('slider', { name: /Winning Score/ })).toBeInTheDocument();
		expect(screen.getByRole('slider', { name: /Hand Size/ })).toBeInTheDocument();
		expect(screen.getByRole('combobox', { name: 'Round Timer' })).toBeInTheDocument();
	});

	it('shows the 60-second default the server actually uses', () => {
		renderModal();
		expect(screen.getByRole('combobox', { name: 'Round Timer' })).toHaveValue('60');
	});

	it('saves No Timer as null so the server can tell it from a missing setting', async () => {
		const onSave = renderModal();
		await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Round Timer' }), 'none');
		await save();
		expect(onSave.mock.calls[0][0].roundTimer).toBeNull();
	});

	it('shows No Timer for a saved null timer', () => {
		renderModal({ ...DEFAULT_GAME_CONFIG, roundTimer: null });
		expect(screen.getByRole('combobox', { name: 'Round Timer' })).toHaveValue('none');
	});
});
