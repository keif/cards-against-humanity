import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_CONFIG, GameConfig } from '@/types';
import GameConfigModal from './GameConfigModal';
import { getCommunityPackCount } from '@/api';

vi.mock('@/api', () => ({ getCommunityPackCount: vi.fn(() => Promise.resolve({ answers: 0, prompts: 0 })) }));

const renderModal = (initialConfig: GameConfig = DEFAULT_GAME_CONFIG) => {
	const onSave = vi.fn();
	render(<GameConfigModal isOpen onClose={vi.fn()} onSave={onSave} initialConfig={initialConfig} />);
	return onSave;
};

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

describe('GameConfigModal winner mode', () => {
	it('offers the four winner modes as one choice, with the Card Czar selected by default', () => {
		renderModal();
		expect(screen.getByRole('group', { name: 'How the winner is picked' })).toBeInTheDocument();
		expect(screen.getAllByRole('radio')).toHaveLength(4);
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

	it('offers Serious Business as a winner mode, with a hint about the winning score', async () => {
		const onSave = renderModal();
		const serious = screen.getByRole('radio', { name: /Serious Business/ });
		expect(serious.closest('label')).toHaveTextContent(/raising the Winning Score/);
		expect(screen.queryByRole('checkbox', { name: /Serious Business/ })).toBeNull();
		await userEvent.click(serious);
		await save();
		expect(onSave.mock.calls[0][0].enabledRules).toMatchObject({ seriousBusiness: true, godIsDead: false, survivalOfTheFittest: false });
	});

	it('keeps a saved Serious Business choice selected', () => {
		renderModal({ ...DEFAULT_GAME_CONFIG, enabledRules: { ...DEFAULT_GAME_CONFIG.enabledRules, seriousBusiness: true } });
		expect(screen.getByRole('radio', { name: /Serious Business/ })).toBeChecked();
		const packCheckboxes = within(screen.getByRole('group', { name: 'Card packs' })).getAllByRole('checkbox');
		expect(screen.getAllByRole('checkbox').length - packCheckboxes.length).toBe(4);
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

describe('GameConfigModal card packs', () => {
	const packs = () => screen.getByRole('group', { name: 'Card packs' });

	it('always deals the base game', () => {
		renderModal();
		const base = within(packs()).getByRole('checkbox', { name: /Base game/ });
		expect(base).toBeChecked();
		expect(base).toBeDisabled();
		expect(within(packs()).getAllByRole('checkbox')).toHaveLength(11);
		expect(screen.getByText('The base game is always in. Dealing 458 answers and 90 prompts.')).toBeInTheDocument();
	});

	it('saves the chosen packs after Base, in a fixed order, and updates the card count', async () => {
		const onSave = renderModal();
		await userEvent.click(within(packs()).getByRole('checkbox', { name: /Not Safe For Humanity/ }));
		await userEvent.click(within(packs()).getByRole('checkbox', { name: /First Expansion/ }));
		expect(screen.getByText('The base game is always in. Dealing 637 answers and 142 prompts.')).toBeInTheDocument();
		await save();
		expect((onSave.mock.calls[0][0] as GameConfig).packs).toEqual(['Base', 'CAHe1', 'NSFH']);
	});

	it('drops a pack when it is unticked', async () => {
		const onSave = renderModal({ ...DEFAULT_GAME_CONFIG, packs: ['Base', 'CAHxmas'] });
		const holiday = within(packs()).getByRole('checkbox', { name: /Holiday Pack/ });
		expect(holiday).toBeChecked();
		await userEvent.click(holiday);
		await save();
		expect((onSave.mock.calls[0][0] as GameConfig).packs).toEqual(['Base']);
	});

	it('goes back to Base only on reset', async () => {
		const onSave = renderModal({ ...DEFAULT_GAME_CONFIG, packs: ['Base', 'NSFH'] });
		await userEvent.click(screen.getByRole('button', { name: /Reset/ }));
		await save();
		expect((onSave.mock.calls[0][0] as GameConfig).packs).toEqual(['Base']);
	});

	it('treats a config saved before packs existed as Base only', () => {
		const { packs: _omit, ...withoutPacks } = DEFAULT_GAME_CONFIG;
		renderModal(withoutPacks as GameConfig);
		expect(within(packs()).getAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked)).toHaveLength(1);
	});

	it('are hidden when the party plays only a custom deck, leaving the other settings', () => {
		render(<GameConfigModal isOpen onClose={vi.fn()} onSave={vi.fn()} deckOnly />);
		expect(screen.queryByRole('group', { name: 'Card packs' })).toBeNull();
		expect(screen.queryByText(/The base game is always in/)).toBeNull();
		expect(screen.getByLabelText(/Hand Size/)).toBeInTheDocument();
	});

	describe('Community', () => {
		it('shows the live count and adds its cards to the deal', async () => {
			vi.mocked(getCommunityPackCount).mockResolvedValueOnce({ answers: 6, prompts: 3 });
			const onSave = renderModal();
			expect(await within(packs()).findByText('9 cards')).toBeInTheDocument();
			const community = within(packs()).getByRole('checkbox', { name: /Community/ });
			expect(community).toBeEnabled();
			await userEvent.click(community);
			expect(screen.getByText('The base game is always in. Dealing 464 answers and 93 prompts.')).toBeInTheDocument();
			await userEvent.click(within(packs()).getByRole('checkbox', { name: /First Expansion/ }));
			await save();
			expect((onSave.mock.calls[0][0] as GameConfig).packs).toEqual(['Base', 'CAHe1', 'Community']);
		});

		it('is disabled when no cards are approved yet', async () => {
			renderModal();
			expect(await within(packs()).findByText('No approved cards yet')).toBeInTheDocument();
			expect(within(packs()).getByRole('checkbox', { name: /Community/ })).toBeDisabled();
		});

		it('is disabled, and says so, when the count fails to load', async () => {
			vi.mocked(getCommunityPackCount).mockRejectedValueOnce(new Error('offline'));
			renderModal();
			expect(await within(packs()).findByText("Couldn't load community cards")).toBeInTheDocument();
			expect(within(packs()).getByRole('checkbox', { name: /Community/ })).toBeDisabled();
		});

		it('shows a saved Community choice as ticked, and lets it be removed, even without a count', async () => {
			vi.mocked(getCommunityPackCount).mockRejectedValueOnce(new Error('offline'));
			const onSave = renderModal({ ...DEFAULT_GAME_CONFIG, packs: ['Base', 'Community'] });
			expect(await within(packs()).findByText("Couldn't load community cards")).toBeInTheDocument();
			const community = within(packs()).getByRole('checkbox', { name: /Community/ });
			expect(community).toBeChecked();
			expect(community).toBeEnabled();
			await userEvent.click(community);
			await save();
			expect((onSave.mock.calls[0][0] as GameConfig).packs).toEqual(['Base']);
		});
	});
});
