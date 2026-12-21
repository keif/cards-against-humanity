import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	batchApproveCards,
	batchRejectCards,
	getCommunityCards,
	getModeratorStats,
	onCardModerated,
	promoteToModerator
} from '@/api';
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
	offVoteUpdated: vi.fn(),
	getReportedDecks: () => Promise.resolve([])
}));

const LONG_WORD = 'a'.repeat(120);

const openDashboard = async () => {
	const view = render(<ModeratorDashboard />);
	fireEvent.change(screen.getByLabelText('Admin Key:'), { target: { value: 'test-key' } });
	fireEvent.click(screen.getByRole('button', { name: 'Access Dashboard' }));
	await screen.findByRole('heading', { name: 'Moderator Dashboard' });
	return view;
};

const cardsResponse = (...ids: number[]) => ({
	cards: ids.map(id => ({ id, text: id === 1 ? LONG_WORD : `Card ${id}`, cardType: 'A' as const, createdAt: '1767225600000' })),
	total: ids.length,
	hasMore: false
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('ModeratorDashboard', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
		vi.mocked(promoteToModerator).mockResolvedValue({ success: true, message: '' });
		vi.mocked(getModeratorStats).mockResolvedValue({
			pending: { total: 1, answerCards: 1, questionCards: 0 },
			approved: { total: 0, answerCards: 0, questionCards: 0 },
			totalSubmissions: 1,
			approvalRate: 0
		});
		vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(1));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	// Unprefixed Tailwind classes are the phone layout; md: applies from 768px up.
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

	it('says how many cards were approved and how many failed', async () => {
		vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(1, 2, 3));
		vi.mocked(batchApproveCards).mockResolvedValue({ success: true, approved: 1, failed: 2 });
		await openDashboard();
		click('Select All');
		click('Approve Selected (3)');

		expect(await screen.findByText('Successfully approved 1 card(s)')).toBeInTheDocument();
		expect(screen.getByText("2 card(s) couldn't be approved")).toBeInTheDocument();
	});

	it('shows no success message when every card failed', async () => {
		vi.mocked(batchRejectCards).mockResolvedValue({ success: true, rejected: 0, failed: 1 });
		await openDashboard();
		click('Select All');
		click(/Reject Selected/);
		click('Confirm Reject');

		expect(await screen.findByText("1 card(s) couldn't be rejected")).toBeInTheDocument();
		expect(screen.queryByText(/Successfully/)).not.toBeInTheDocument();
	});

	it('replaces an earlier success message when the next batch fails', async () => {
		vi.mocked(batchApproveCards)
			.mockResolvedValueOnce({ success: true, approved: 1, failed: 0 })
			.mockResolvedValueOnce({ success: true, approved: 0, failed: 1 });
		await openDashboard();
		click('Select All');
		click(/Approve Selected/);
		await screen.findByText('Successfully approved 1 card(s)');
		click('Select All');
		click(/Approve Selected/);

		await screen.findByText("1 card(s) couldn't be approved");
		expect(screen.queryByText(/Successfully/)).not.toBeInTheDocument();
	});

	// These must match RejectionReason in server/src/types/moderation.ts.
	it.each([
		['Inappropriate Content', 'offensive', undefined],
		['Duplicate Card', 'duplicate', undefined],
		['Low Quality', 'poor_grammar', undefined],
		['Other', 'custom', 'Not a card']
	])('sends a reason the server accepts for %s', async (label, reason, customReason) => {
		vi.mocked(batchRejectCards).mockResolvedValue({ success: true, rejected: 1, failed: 0 });
		await openDashboard();
		click('Select All');
		click(/Reject Selected/);
		fireEvent.click(screen.getByLabelText(label));
		if (customReason) {
			fireEvent.change(screen.getByLabelText('Custom Reason:'), { target: { value: customReason } });
		}
		click('Confirm Reject');

		await screen.findByText('Successfully rejected 1 card(s)');
		expect(batchRejectCards).toHaveBeenLastCalledWith([1], reason, customReason);
	});

	it('keeps a card ticked while the list refreshes after approving', async () => {
		vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(1, 2));
		vi.mocked(batchApproveCards).mockResolvedValue({ success: true, approved: 1, failed: 0 });
		await openDashboard();
		fireEvent.click(screen.getAllByRole('checkbox')[0]);
		let finishRefresh!: (value: ReturnType<typeof cardsResponse>) => void;
		vi.mocked(getCommunityCards).mockReturnValue(new Promise(resolve => { finishRefresh = resolve; }));
		click(/Approve Selected/);
		await screen.findByText('Successfully approved 1 card(s)');

		fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await act(async () => finishRefresh(cardsResponse(2)));

		expect(screen.getByText('1 selected')).toBeInTheDocument();
	});

	describe('when another moderator handles a card', () => {
		const otherModeratorLeaves = async (...ids: number[]) => {
			vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(...ids));
			const notify = vi.mocked(onCardModerated).mock.lastCall![0];
			await act(async () => notify({ cardIds: [2], status: 'approved' }));
		};

		beforeEach(() => {
			vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(1, 2));
		});

		it('drops that card from the selection', async () => {
			await openDashboard();
			click('Select All');
			expect(screen.getByText('2 selected')).toBeInTheDocument();

			await otherModeratorLeaves(1);

			expect(screen.getByText('1 selected')).toBeInTheDocument();
		});

		it('removes that card at once, before the list has reloaded', async () => {
			await openDashboard();
			click('Select All');

			vi.mocked(getCommunityCards).mockReturnValue(new Promise(() => {}));
			const notify = vi.mocked(onCardModerated).mock.lastCall![0];
			await act(async () => notify({ cardIds: [2], status: 'approved' }));

			expect(screen.getByText('1 selected')).toBeInTheDocument();
			expect(screen.queryByText('Card 2')).not.toBeInTheDocument();
		});

		it('ignores an older refresh that finishes after a newer one', async () => {
			await openDashboard();
			const notify = vi.mocked(onCardModerated).mock.lastCall![0];
			let finishOldRefresh!: (value: ReturnType<typeof cardsResponse>) => void;
			vi.mocked(getCommunityCards).mockReturnValueOnce(new Promise(resolve => { finishOldRefresh = resolve; }));
			await act(async () => notify({ cardIds: [3], status: 'approved' }));
			vi.mocked(getCommunityCards).mockResolvedValue(cardsResponse(1));
			await act(async () => notify({ cardIds: [2], status: 'approved' }));

			await act(async () => finishOldRefresh(cardsResponse(1, 2)));

			expect(screen.queryByText('Card 2')).not.toBeInTheDocument();
		});

		it('keeps an open reject pop-up and its typed reason', async () => {
			await openDashboard();
			click('Select All');
			click(/Reject Selected/);
			fireEvent.click(screen.getByLabelText('Other'));
			fireEvent.change(screen.getByLabelText('Custom Reason:'), { target: { value: 'Half typed' } });

			// Hold the refresh open, so the list is checked while it reloads
			vi.mocked(getCommunityCards).mockReturnValue(new Promise(() => {}));
			const notify = vi.mocked(onCardModerated).mock.lastCall![0];
			await act(async () => notify({ cardIds: [2], status: 'approved' }));

			expect(screen.getByLabelText('Custom Reason:')).toHaveValue('Half typed');
		});

		it('keeps a failure message on screen through the refresh', async () => {
			vi.mocked(batchApproveCards).mockResolvedValue({ success: true, approved: 1, failed: 1 });
			await openDashboard();
			click('Select All');
			click(/Approve Selected/);
			await screen.findByText("1 card(s) couldn't be approved");

			await otherModeratorLeaves(1);

			expect(screen.getByText("1 card(s) couldn't be approved")).toBeInTheDocument();
		});
	});
});
