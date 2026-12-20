import { render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, describe, it, expect, vi } from 'vitest';
import DropCardSpace from './DropCardSpace';
import { Q } from '../Card/Card';
import { JUDGE, JUDGE_SELECTING, JUDGE_WAITING, PLAYER, PLAYER_SELECTING, PLAYER_WAITING, VIEWING_WINNER } from '@/constants/constants';

const renderWithDnd = (ui: React.ReactElement) => {
	return render(<DndProvider backend={HTML5Backend}>{ui}</DndProvider>);
};

const mockQCard = {
	cardType: Q,
	text: 'What is the best thing in life?',
	id: 1
};

const mockPlayerChoice = {
	cardType: 'A' as const,
	text: 'Crushing your enemies',
	id: 2
};

describe('DropCardSpace Component', () => {
	describe('Player Selecting State', () => {
		it('renders with placeholder when player has no choice', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={0}
					roundRole={PLAYER}
					roundState={PLAYER_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.getByText(/Drop Card Here/i)).toBeInTheDocument();
		});

		it('renders with player choice when card is selected', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={2}
					roundRole={PLAYER}
					roundState={PLAYER_SELECTING}
					QCard={mockQCard}
					playerChoice={mockPlayerChoice}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.getByText(/Crushing your enemies/)).toBeInTheDocument();
			expect(screen.queryByText(/Drop Card Here/i)).not.toBeInTheDocument();
		});

		it('uses the singular for one card', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={1}
					roundRole={PLAYER}
					roundState={PLAYER_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText('1 Player In')).toBeInTheDocument();
		});

		it('shows status with cards in count', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={3}
					roundRole={PLAYER}
					roundState={PLAYER_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/3 Players In/)).toBeInTheDocument();
		});
	});

	describe('Judge Selecting State', () => {
		it('renders with placeholder for judge', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={4}
					roundRole={JUDGE}
					roundState={JUDGE_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.getByText(/Drop Card Here/i)).toBeInTheDocument();
		});

		it('does not show status when judge is selecting', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={4}
					roundRole={JUDGE}
					roundState={JUDGE_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.queryByText(/4 Players In/)).not.toBeInTheDocument();
		});

		it('shows only question card for player during judge selecting', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={4}
					roundRole={PLAYER}
					roundState={JUDGE_SELECTING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.queryByText(/Drop Card Here/i)).not.toBeInTheDocument();
		});
	});

	describe('Waiting States', () => {
		it('shows only question card for player waiting', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={3}
					roundRole={PLAYER}
					roundState={PLAYER_WAITING}
					QCard={mockQCard}
					playerChoice={mockPlayerChoice}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.queryByText(/Crushing your enemies/)).not.toBeInTheDocument();
			expect(screen.getByText(/3 Players In/)).toBeInTheDocument();
		});

		it('shows only question card for judge waiting', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={2}
					roundRole={JUDGE}
					roundState={JUDGE_WAITING}
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.queryByText(/Drop Card Here/i)).not.toBeInTheDocument();
			expect(screen.getByText(/2 Players In/)).toBeInTheDocument();
		});
	});

	describe('Viewing Winner State', () => {
		it('renders with player choice during winner view', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={5}
					roundRole={PLAYER}
					roundState={VIEWING_WINNER}
					QCard={mockQCard}
					playerChoice={mockPlayerChoice}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.getByText(/What is the best thing in life/)).toBeInTheDocument();
			expect(screen.getByText(/Crushing your enemies/)).toBeInTheDocument();
		});

		it('does not show cards in status during winner view', () => {
			renderWithDnd(
				<DropCardSpace
					playersIn={5}
					roundRole={PLAYER}
					roundState={VIEWING_WINNER}
					QCard={mockQCard}
					playerChoice={mockPlayerChoice}
					dropHandler={vi.fn()}
				/>
			);
			expect(screen.queryByText(/5 Players In/)).not.toBeInTheDocument();
		});
	});

	describe('Invalid State Combinations', () => {
		it('renders error message for invalid state combination', () => {
			const { container } = renderWithDnd(
				<DropCardSpace
					playersIn={0}
					roundRole="invalid-role"
					roundState="invalid-state"
					QCard={mockQCard}
					playerChoice={null}
					dropHandler={vi.fn()}
				/>
			);
			expect(container.textContent).toContain('invalid combination');
			expect(container.textContent).toContain('invalid-role');
			expect(container.textContent).toContain('invalid-state');
		});
	});

	it.each([
		['the drop slot', PLAYER_SELECTING, 'Drop Card Here'],
		['the winning card', VIEWING_WINNER, 'Crushing your enemies'],
	])('shrinks the prompt and %s together on phones too narrow for full-size cards', (_name, roundState, text) => {
		renderWithDnd(
			<DropCardSpace
				playersIn={1}
				roundRole={PLAYER}
				roundState={roundState}
				QCard={mockQCard}
				playerChoice={roundState === VIEWING_WINNER ? mockPlayerChoice : null}
				dropHandler={vi.fn()}
			/>
		);
		const shrunk = '.min-\\[381px\\]\\:max-\\[460px\\]\\:\\[zoom\\:0\\.82\\]';
		expect(screen.getByText(/What is the best thing in life/).closest(shrunk)).not.toBeNull();
		expect(screen.getByText(text).closest(shrunk)).not.toBeNull();
	});

	describe('a full Pick 2 or Pick 3 before it is played', () => {
		const width = window.innerWidth;
		afterEach(() => { window.innerWidth = width; });

		const cardsAt = (innerWidth: number, picked: number, needed = picked) => {
			window.innerWidth = innerWidth;
			renderWithDnd(
				<DropCardSpace
					playersIn={0}
					roundRole={PLAYER}
					roundState={PLAYER_SELECTING}
					QCard={{ ...mockQCard, numAnswers: needed }}
					playerChoice={null}
					droppedCards={Array.from({ length: picked }, (_, i) => ({ cardType: 'A' as const, id: 10 + i, text: `Pick ${i + 1}.` }))}
					dropHandler={vi.fn()}
				/>
			);
			return screen.getAllByText(/^Pick \d\.$/).map(el => el.closest<HTMLElement>('[data-qa="card"]')!);
		};

		it.each([2, 3])('steps %i cards down in order on a phone, with none moved sideways', (count) => {
			const cards = cardsAt(390, count);
			expect(cards.map(card => card.textContent?.slice(0, 7))).toEqual(Array.from({ length: count }, (_, i) => `Pick ${i + 1}.`));
			cards.forEach((card, i) => {
				expect(card.style.transform).toBe('');
				expect(card.className.includes('-mt-[156px]')).toBe(i > 0);
			});
		});

		it.each([2, 3])('still fans %i cards out on a wide screen', (count) => {
			const cards = cardsAt(1280, count);
			expect(cards[0].style.transform).toContain('translateX(-');
			expect(cards.some(card => card.className.includes('-mt-'))).toBe(false);
		});

		it('keeps the open slots in plain rows until the last card is in', () => {
			const cards = cardsAt(390, 2, 3);
			expect(screen.getAllByText('Drop Card Here')).toHaveLength(1);
			expect(cards.some(card => card.className.includes('-mt-'))).toBe(false);
		});
	});
});
