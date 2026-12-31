import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CardRules, DEFAULT_CARD_RULES } from '@/types';
import CardRulesEditor from './CardRulesEditor';

const open = (initial = DEFAULT_CARD_RULES) => {
	const changed = vi.fn();
	const Lobby = () => {
		const [rules, setRules] = useState<CardRules>(initial);
		return <CardRulesEditor rules={rules} onChange={next => { changed(next); setRules(next); }} />;
	};
	render(<Lobby />);
	return changed;
};
const pick = (name: string, option: string) => userEvent.selectOptions(screen.getByRole('combobox', { name }), option);

describe('CardRulesEditor', () => {
	it('starts with 8s wild and nothing else', () => {
		open();
		expect(screen.getByRole('combobox', { name: 'Wild card' })).toHaveValue('8');
		expect(screen.getByRole('combobox', { name: 'Second wild card' })).toHaveValue('');
		expect(screen.queryByRole('combobox', { name: 'Second draw-two card' })).toBeNull();
	});

	it('gives a rank a power, moves it and takes it away', async () => {
		const changed = open();
		await pick('Skip card', 'Jacks');
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, powers: { 8: 'wild', J: 'skip' } });
		await pick('Skip card', '10s');
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, powers: { 8: 'wild', T: 'skip' } });
		await pick('Wild card', 'None');
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, powers: { T: 'skip' } });
	});

	it('keeps a choice in the box it was made in', async () => {
		open({ ...DEFAULT_CARD_RULES, powers: {} });
		await pick('Second wild card', '3s');
		expect(screen.getByRole('combobox', { name: 'Wild card' })).toHaveValue('');
		expect(screen.getByRole('combobox', { name: 'Second wild card' })).toHaveValue('3');
	});

	it('does not offer a rank that already does something', () => {
		open();
		expect(within(screen.getByRole('combobox', { name: 'Skip card' })).getByRole('option', { name: '8s' })).toBeDisabled();
		expect(within(screen.getByRole('combobox', { name: 'Wild card' })).getByRole('option', { name: '8s' })).toBeEnabled();
	});

	it('changes the numbers, and back to the usual deal', async () => {
		const changed = open();
		await pick('Cards dealt', '7 (5 players at most)');
		await pick('Most draws a turn', '1');
		await pick('Play to', 'One round');
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, handSize: 7, maxDraws: 1, playTo: 1 });
		await pick('Cards dealt', '5, or 7 with two players');
		expect(changed.mock.lastCall![0].handSize).toBeUndefined();
	});

	it('goes back to the usual rules', async () => {
		const changed = open({ powers: { K: 'wild', Q: 'reverse' }, maxDraws: 2, playTo: 50 });
		await userEvent.click(screen.getByRole('button', { name: 'Back to the usual rules' }));
		expect(changed).toHaveBeenLastCalledWith(DEFAULT_CARD_RULES);
		expect(screen.getByRole('combobox', { name: 'Wild card' })).toHaveValue('8');
		expect(screen.getByRole('combobox', { name: 'Reverse card' })).toHaveValue('');
	});

	it('names the game, and keeps the name when the rules go back', async () => {
		const changed = open({ ...DEFAULT_CARD_RULES, maxDraws: 2 });
		const name = screen.getByRole('textbox', { name: 'Name your game' });
		expect(name).toHaveAttribute('maxlength', '40');
		await userEvent.type(name, 'Fun');
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, maxDraws: 2, name: 'Fun' });
		await userEvent.click(screen.getByRole('button', { name: 'Back to the usual rules' }));
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_CARD_RULES, name: 'Fun' });
		await userEvent.clear(name);
		expect(changed.mock.lastCall![0].name).toBeUndefined();
	});

	it('has a link to the game as it stands, and copies the new one after a change', async () => {
		const user = userEvent.setup(); // brings a clipboard
		open();
		const link = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Link to this game' }).value;
		await user.click(screen.getByRole('button', { name: 'Copy game link' }));
		expect(await navigator.clipboard.readText()).toBe(link());
		expect(screen.getByText('Copied.')).toBeInTheDocument();
		await pick('Skip card', 'Jacks');
		expect(link()).toContain('/play#wild=8&skip=J');
		expect(screen.queryByText('Copied.')).toBeNull();
	});

	it('does not join the party when Enter is pressed in a box', async () => {
		const joined = vi.fn((event: React.FormEvent) => event.preventDefault());
		render(<form onSubmit={joined}><CardRulesEditor rules={DEFAULT_CARD_RULES} onChange={vi.fn()} /><button>Join party</button></form>);
		await userEvent.type(screen.getByRole('textbox', { name: 'Name your game' }), '{Enter}');
		await userEvent.type(screen.getByRole('textbox', { name: 'Link to this game' }), '{Enter}');
		expect(joined).not.toHaveBeenCalled();
	});
});
