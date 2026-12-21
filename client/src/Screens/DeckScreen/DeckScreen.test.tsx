import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createParty, getDeck, reportDeck } from '@/api';
import { Deck } from '@/types';
import DeckScreen from './DeckScreen';

vi.mock('@/api', () => ({ createParty: vi.fn(), getDeck: vi.fn(), reportDeck: vi.fn() }));

const ID = '0123456789abcdef';
const deckOf = (prompts: number, answers: number, extra: Partial<Deck> = {}): Deck => ({
	id: ID, title: 'Our chat', createdAt: '', updatedAt: '',
	prompts: Array.from({ length: prompts }, (_, i) => `Prompt ${i} _?`),
	answers: Array.from({ length: answers }, (_, i) => `Answer ${i}`),
	...extra,
});

const Lobby = () => { const { pathname, state } = useLocation(); return <p>{pathname} {JSON.stringify(state)}</p>; };
const open = () => render(
	<MemoryRouter initialEntries={[`/decks/${ID}`]}>
		<Routes>
			<Route path="/decks/:deckID" element={<DeckScreen />} />
			<Route path="/join/:partyCode" element={<Lobby />} />
		</Routes>
	</MemoryRouter>
);
const startButton = () => screen.findByRole('button', { name: 'Start a party with this deck' });

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(getDeck).mockResolvedValue(deckOf(5, 39));
	vi.mocked(createParty).mockResolvedValue('k7qxmz');
});
afterEach(() => localStorage.clear());

describe('DeckScreen', () => {
	it('shows the title, the counts and every card', async () => {
		open();
		expect(await screen.findByRole('heading', { name: 'Our chat' })).toBeInTheDocument();
		expect(screen.getByText(/5 prompts and 39 answers/)).toBeInTheDocument();
		const all = screen.getByText('See all 44 cards').closest('details')!;
		expect(within(all).getAllByRole('listitem', { hidden: true })).toHaveLength(44);
	});

	it('draws blanks in prompts but leaves underscores in answers alone', async () => {
		vi.mocked(getDeck).mockResolvedValue(deckOf(0, 0, { prompts: ['Why _?'], answers: ['user_name'] }));
		open();
		const all = (await screen.findByText('See all 2 cards')).closest('details')!;
		expect(within(all).getAllByRole('listitem', { hidden: true }).map(li => li.textContent)).toEqual(['Why ____?', 'user_name']);
	});

	it('shows HTML in a deck as text, never as markup', async () => {
		const html = '<img src=x onerror=alert(1)>';
		vi.mocked(getDeck).mockResolvedValue(deckOf(0, 0, { title: `<b>${html}</b>`, prompts: [`${html} _`], answers: [html] }));
		const { container } = open();
		await screen.findByRole('heading', { name: `<b>${html}</b>` });
		expect(container.querySelector('img')).toBeNull();
		expect(screen.getAllByText(html).length).toBeGreaterThan(1); // on the sample card and in the list
	});

	it('starts a party with only this deck by default', async () => {
		open();
		await userEvent.click(await startButton());
		expect(await screen.findByText(`/join/k7qxmz ${JSON.stringify({ deck: { id: ID, title: 'Our chat', only: true } })}`)).toBeInTheDocument();
	});

	it('mixes a small deck with the base game, saying what playing it alone needs', async () => {
		vi.mocked(getDeck).mockResolvedValue(deckOf(5, 38));
		open();
		const start = await startButton();
		expect(screen.getByRole('radio', { name: /Only this deck/ })).toBeDisabled();
		expect(screen.getByText('Needs 5 prompts and 39 answers.')).toBeInTheDocument();
		await userEvent.click(start);
		expect(await screen.findByText(/"only":false/)).toBeInTheDocument();
	});

	it('says so and allows a retry when the party can\'t be made', async () => {
		vi.mocked(createParty).mockRejectedValueOnce(new Error('x'));
		open();
		await userEvent.click(await startButton());
		expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t start a party');
		await userEvent.click(await startButton());
		expect(await screen.findByText(/^\/join\/k7qxmz/)).toBeInTheDocument();
	});

	it('says why a missing deck can\'t be shown', async () => {
		vi.mocked(getDeck).mockRejectedValue(new Error('No deck here. It may have expired or been removed.'));
		open();
		expect(await screen.findByRole('alert')).toHaveTextContent('No deck here');
	});

	it('offers editing only in the browser that holds the key', async () => {
		const { unmount } = open();
		await startButton();
		expect(screen.queryByRole('link', { name: 'Edit this deck' })).toBeNull();
		unmount();
		localStorage.setItem(`deck-key:${ID}`, 'k');
		open();
		expect(await screen.findByRole('link', { name: 'Edit this deck' })).toHaveAttribute('href', `/decks/${ID}/edit`);
	});

	it('sends a report with its reason, and asks for one if missing', async () => {
		vi.mocked(reportDeck).mockRejectedValueOnce(new Error('Too many reports. Try again in an hour.')).mockResolvedValueOnce({ success: true });
		open();
		await userEvent.click(await screen.findByRole('button', { name: 'Report this deck' }));
		await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Choose a reason');
		expect(reportDeck).not.toHaveBeenCalled();

		await userEvent.selectOptions(screen.getByLabelText('What\'s wrong with it?'), 'personal_info');
		await userEvent.type(screen.getByLabelText(/Which card/), 'Answer 3');
		await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Too many reports');
		await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
		expect(reportDeck).toHaveBeenLastCalledWith(ID, 'personal_info', 'Answer 3');
		expect(await screen.findByText(/Report sent/)).toBeInTheDocument();
	});
});
