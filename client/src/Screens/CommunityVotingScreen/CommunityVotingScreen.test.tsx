import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCommunityCards, getUserVote } from '@/api';
import CommunityVotingScreen from './CommunityVotingScreen';

vi.mock('@/api', () => ({
	getCommunityCards: vi.fn(),
	getUserVote: vi.fn(),
	castVote: vi.fn(),
	removeVote: vi.fn(),
	onVoteUpdated: vi.fn(),
	offVoteUpdated: vi.fn()
}));

// Unprefixed Tailwind classes are the phone layout; md: applies from 768px up.
describe('CommunityVotingScreen phone layout', () => {
	beforeEach(() => {
		vi.mocked(getUserVote).mockResolvedValue({ voted: false });
	});

	it('stacks the filters on phones and puts them side by side from md up', async () => {
		vi.mocked(getCommunityCards).mockResolvedValue({ cards: [], total: 0, hasMore: false });
		render(<CommunityVotingScreen />);
		await screen.findByText('No cards to review right now.');

		const filters = screen.getByLabelText('Sort By:').parentElement?.parentElement;
		expect(filters).toHaveClass('flex-col', 'md:flex-row');
		expect(filters).not.toHaveClass('md:flex-col');
	});

	it('stacks each card above its votes on phones and wraps long words', async () => {
		const text = 'a'.repeat(120);
		vi.mocked(getCommunityCards).mockResolvedValue({
			cards: [{ id: 1, text, cardType: 'A', createdAt: '2026-01-01T00:00:00Z' }],
			total: 1,
			hasMore: false
		});
		const { container } = render(<CommunityVotingScreen />);

		const cardText = await screen.findByText(text);
		expect(cardText).toHaveClass('break-words');
		expect(container.firstChild).toHaveClass('w-full');
		expect(cardText.parentElement?.parentElement).toHaveClass('flex-col', 'md:flex-row');
	});
});
