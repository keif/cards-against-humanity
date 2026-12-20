import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getReportedDecks, moderateDeck } from '@/api';
import { ReportedDeck } from '@/types';
import ReportedDecks from './ReportedDecks';

vi.mock('@/api', () => ({ getReportedDecks: vi.fn(), moderateDeck: vi.fn() }));

const reported: ReportedDeck = {
	deck: { id: '0123456789abcdef', title: 'Bad <b>deck</b>', prompts: ['Why _?'], answers: ['<i>x</i>'], createdAt: '', updatedAt: '' },
	reportCount: 30,
	reports: [{ reason: 'harassment', details: '<u>card 2</u>', at: '2026-12-20T00:00:00.000Z' }],
};

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(getReportedDecks).mockResolvedValueOnce([reported]).mockResolvedValue([]);
	vi.mocked(moderateDeck).mockResolvedValue({ success: true });
});

describe('ReportedDecks', () => {
	it('lists each deck with its reports and cards, as plain text', async () => {
		const { container } = render(<ReportedDecks />);
		expect(await screen.findByRole('link', { name: 'Bad <b>deck</b>' })).toHaveAttribute('href', '/decks/0123456789abcdef');
		expect(screen.getByText('30 reports, latest 1 shown')).toBeInTheDocument();
		expect(screen.getByText(/<u>card 2<\/u>/)).toBeInTheDocument();
		expect(screen.getByText('<i>x</i>')).toBeInTheDocument();
		expect(container.querySelector('b, i, u')).toBeNull();
	});

	it('removes a deck only after confirming, then refreshes the list', async () => {
		render(<ReportedDecks />);
		await userEvent.click(await screen.findByRole('button', { name: 'Remove deck' }));
		expect(moderateDeck).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Remove it' }));
		expect(moderateDeck).toHaveBeenCalledWith('0123456789abcdef', 'remove');
		expect(await screen.findByText('No decks have been reported.')).toBeInTheDocument();
	});

	it('clears reports without removing the deck', async () => {
		render(<ReportedDecks />);
		await userEvent.click(await screen.findByRole('button', { name: 'Keep deck, clear reports' }));
		expect(moderateDeck).toHaveBeenCalledWith('0123456789abcdef', 'dismiss');
	});

	it('shows a failure and keeps the list', async () => {
		vi.mocked(moderateDeck).mockRejectedValue(new Error('Could not moderate the deck. Try again.'));
		render(<ReportedDecks />);
		await userEvent.click(await screen.findByRole('button', { name: 'Keep deck, clear reports' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Could not moderate the deck');
		expect(screen.getByRole('link', { name: 'Bad <b>deck</b>' })).toBeInTheDocument();
	});

	it('ignores an older list that arrives after a deck was cleared', async () => {
		let finishRefresh: (decks: ReportedDeck[]) => void = () => {};
		vi.mocked(getReportedDecks).mockReset()
			.mockResolvedValueOnce([reported])
			.mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }))
			.mockResolvedValue([]);
		render(<ReportedDecks />);
		const keep = await screen.findByRole('button', { name: 'Keep deck, clear reports' });
		await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
		await userEvent.click(keep);
		await screen.findByText('No decks have been reported.');
		await act(async () => finishRefresh([reported]));
		expect(screen.getByText('No decks have been reported.')).toBeInTheDocument();
	});
});
