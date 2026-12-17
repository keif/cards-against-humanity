import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCommunityCards, getModeratorStats, promoteToModerator } from '@/api';
import ModeratorDashboard from './ModeratorDashboard';

vi.mock('@/api', () => ({
	promoteToModerator: vi.fn(),
	getModeratorStats: vi.fn(),
	getCommunityCards: vi.fn(),
	batchApproveCards: vi.fn(),
	batchRejectCards: vi.fn(),
	onCardModerated: vi.fn(),
	offCardModerated: vi.fn(),
	onVoteUpdated: vi.fn(),
	offVoteUpdated: vi.fn()
}));

const LONG_WORD = 'a'.repeat(120);

const openDashboard = async () => {
	const view = render(<ModeratorDashboard />);
	fireEvent.change(screen.getByLabelText('Admin Key:'), { target: { value: 'test-key' } });
	fireEvent.click(screen.getByRole('button', { name: 'Access Dashboard' }));
	await screen.findByRole('heading', { name: 'Moderator Dashboard' });
	return view;
};

// Unprefixed Tailwind classes are the phone layout; md: applies from 768px up.
describe('ModeratorDashboard phone layout', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
		vi.mocked(promoteToModerator).mockResolvedValue({ success: true, message: '' });
		vi.mocked(getModeratorStats).mockResolvedValue({
			pending: { total: 1, answerCards: 1, questionCards: 0 },
			approved: { total: 0, answerCards: 0, questionCards: 0 },
			totalSubmissions: 1,
			approvalRate: 0
		});
		vi.mocked(getCommunityCards).mockResolvedValue({
			cards: [{ id: 1, text: LONG_WORD, cardType: 'A', createdAt: '1767225600000' }],
			total: 1,
			hasMore: false
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps the sign-in page to the screen width', () => {
		const { container } = render(<ModeratorDashboard />);

		expect(container.firstChild).toHaveClass('w-full', 'p-4', 'md:p-8');
	});

	it('uses one column on phones and several from md up', async () => {
		const { container } = await openDashboard();

		expect(container.firstChild).toHaveClass('w-full', 'p-4', 'md:p-8');
		const grids = container.querySelectorAll('.grid');
		expect(grids).toHaveLength(2);
		grids.forEach(grid => {
			expect(grid).toHaveClass('grid-cols-1');
			expect(grid).not.toHaveClass('md:grid-cols-1');
		});
		expect(screen.getByRole('button', { name: /Approve Selected/ }).parentElement).toHaveClass('flex-col', 'md:flex-row');
		expect(screen.getByText(LONG_WORD)).toHaveClass('break-words');
	});

	it('stacks the reject buttons on phones and lets the pop-up scroll', async () => {
		await openDashboard();
		fireEvent.click(screen.getByRole('button', { name: 'Select All' }));
		fireEvent.click(screen.getByRole('button', { name: /Reject Selected/ }));

		const buttons = screen.getByRole('button', { name: 'Confirm Reject' }).parentElement;
		expect(buttons).toHaveClass('flex-col', 'md:flex-row');
		expect(buttons?.parentElement).toHaveClass('overflow-y-auto');
	});
});
