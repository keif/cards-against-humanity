import { render, screen } from '@testing-library/react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { describe, it, expect, vi } from 'vitest';
import Card, { Q, A, TITLE, PLACEHOLDER, LINK, answerTextSize, inviteCodeSize, plainText, questionTextSize } from './Card';

// Helper to wrap components with DnD context
const renderWithDnd = (ui: React.ReactElement) => {
	return render(<DndProvider backend={HTML5Backend}>{ui}</DndProvider>);
};

describe('Card Component', () => {
	it('renders a Question card with text', () => {
		renderWithDnd(
			<Card cardType={Q} text="What is the meaning of life?" id={1} />
		);
		expect(screen.getByText(/What is the meaning of life/)).toBeInTheDocument();
	});

	it('replaces underscore with blank line in Question cards', () => {
		renderWithDnd(
			<Card cardType={Q} text="_ is the best thing ever" id={2} />
		);
		expect(screen.getByText(/__________ is the best thing ever/)).toBeInTheDocument();
	});

	it('renders a Title card', () => {
		renderWithDnd(<Card cardType={TITLE} />);
		expect(screen.getByText(/Cardi Party/i)).toBeInTheDocument();
	});

	it('renders a Placeholder card', () => {
		renderWithDnd(<Card cardType={PLACEHOLDER} />);
		expect(screen.getByText(/Drop Card Here/i)).toBeInTheDocument();
	});

	it('renders an Answer card with text', () => {
		renderWithDnd(
			<Card cardType={A} text="A hilarious answer" id={3} index={0} />
		);
		expect(screen.getByText(/A hilarious answer/)).toBeInTheDocument();
	});

	describe('Community cards', () => {
		it('label player-made prompts and answers COMMUNITY instead of the house wordmark', () => {
			renderWithDnd(<>
				<Card cardType={Q} text="Why _?" id={100004} expansion="Community" />
				<Card cardType={A} text="An answer" id={100005} index={0} expansion="Community" />
			</>);
			expect(screen.getAllByText('COMMUNITY')).toHaveLength(2);
			expect(screen.getAllByText('CMTY')).toHaveLength(2);
			expect(screen.queryByText('PHUCKING CARDS')).toBeNull();
			expect(screen.getByText('Nº 100004')).toBeInTheDocument();
		});

		it('keeps the usual footer on official cards', () => {
			renderWithDnd(<Card cardType={Q} text="Why _?" id={4} expansion="Base" />);
			expect(screen.getByText('PHUCKING CARDS')).toBeInTheDocument();
			expect(screen.queryByText('COMMUNITY')).toBeNull();
		});
	});

	it('label cards from a custom deck CUSTOM, without their made-up numbers', () => {
		renderWithDnd(<>
			<Card cardType={Q} text="Why _?" id={999500} expansion="Custom" />
			<Card cardType={A} text="An answer" id={999000} index={0} expansion="Custom" />
		</>);
		expect(screen.getAllByText('CUSTOM')).toHaveLength(2);
		expect(screen.queryByText(/Nº/)).toBeNull();
		expect(screen.queryByText('PHUCKING CARDS')).toBeNull();
	});

	it('renders Question card with status', () => {
		renderWithDnd(
			<Card
				cardType={Q}
				text="Test question"
				status="3 Cards In"
				id={4}
			/>
		);
		expect(screen.getByText(/3 Cards In/)).toBeInTheDocument();
	});

	describe('invite (LINK) card', () => {
		const renderInviteFor = (code: string) => {
			window.history.pushState({}, '', `/join/${code}`);
			renderWithDnd(<Card cardType={LINK} link={code} />);
			return screen.getByRole('button', { name: `Copy invite link for party ${code}` });
		};

		it('shows a short code at full size', () => {
			const button = renderInviteFor('k7qx2');
			expect(button).toHaveTextContent('k7qx2');
			expect(button.className).toContain('text-[28px]');
		});

		it('shrinks and wraps a 20-character code so it stays inside the card', () => {
			const button = renderInviteFor('late-night_crew_2026');
			expect(button.className).toContain('text-[18px]');
			expect(screen.getByText('late-night_crew_2026')).toHaveClass('break-all');
		});

		it('sits straight, with room below for the TV link', () => {
			const card = renderInviteFor('k7qx2').parentElement!;
			expect(card).toHaveClass('my-6');
			expect(card.className).not.toContain('rotate');
		});
	});

	describe('answer card discard button', () => {
		it('hangs the discard button off the corner, clear of the answer text', () => {
			renderWithDnd(<Card cardType={A} text="An answer" id={7} onDiscard={() => {}} />);
			const button = screen.getByRole('button', { name: 'Discard "An answer"' });
			expect(button.className).toContain('-top-1.5');
			expect(button.className).toContain('-right-1.5');
		});

		it('floats a spacer into the text so the first line wraps clear of the button', () => {
			const { container } = renderWithDnd(<Card cardType={A} text="Taking off your shirt." id={7} onDiscard={() => {}} />);
			const spacer = container.querySelector('span.float-right');
			expect(spacer).toHaveAttribute('aria-hidden', 'true');
			expect(spacer?.nextElementSibling?.textContent).toBe('Taking off your shirt.');
		});

		it('leaves no spacer when discarding is off', () => {
			const { container } = renderWithDnd(<Card cardType={A} text="Taking off your shirt." id={7} />);
			expect(container.querySelector('span.float-right')).toBeNull();
		});
	});

	it('hyphenates only long words on answer and prompt cards', () => {
		const { container } = renderWithDnd(<><Card cardType={A} text="Autocannibalism." id={405} /><Card cardType={Q} text="Prompt _" id={1} /></>);
		for (const card of container.querySelectorAll('.card-text')) {
			expect(card).toHaveClass('hyphens-auto', '[hyphenate-limit-chars:10_4_4]');
		}
	});

	it('names each discard button after its card, without markup or raw entities', () => {
		renderWithDnd(<Card cardType={A} text="A Super Soaker&trade; that's <i>fabulous</i>." id={9} onDiscard={() => {}} />);
		expect(screen.getByRole('button', { name: 'Discard "A Super Soaker™ that\'s fabulous."' })).toBeInTheDocument();
	});

	describe('plainText', () => {
		it('decodes entities and drops tags', () => {
			expect(plainText('Fish &amp; chips&trade; <b>now</b>')).toBe('Fish & chips™ now');
		});

		it('returns an empty string for missing text', () => {
			expect(plainText(undefined)).toBe('');
			expect(plainText('')).toBe('');
		});

		it('never runs markup it decodes', () => {
			const spy = vi.fn();
			(window as unknown as { __xss: () => void }).__xss = spy;
			expect(plainText('<img src=x onerror="window.__xss()">Hi<script>window.__xss()</script>')).toBe('Hiwindow.__xss()');
			expect(spy).not.toHaveBeenCalled();
		});
	});

	describe('answerTextSize', () => {
		it('keeps the full size for typical answers, including the 57-char boundary', () => {
			expect(answerTextSize('Flying sex snakes.')).toContain('max-[380px]:text-[17px]');
			expect(answerTextSize('a'.repeat(57))).toContain('max-[380px]:text-[17px]');
		});

		it('steps down on phones from 58 chars', () => {
			expect(answerTextSize('a'.repeat(58))).toContain('max-[380px]:text-[14px]');
			expect(answerTextSize('a'.repeat(105))).toContain('max-[380px]:text-[14px]');
		});

		it('uses the smallest size for the longest answers', () => {
			const size = answerTextSize('a'.repeat(106));
			expect(size).toContain('text-[17px]');
			expect(size).toContain('max-[380px]:text-[12px]');
		});

		it('treats missing or empty text as short', () => {
			expect(answerTextSize(undefined)).toContain('max-[380px]:text-[17px]');
			expect(answerTextSize('')).toContain('max-[380px]:text-[17px]');
		});
	});

	describe('inviteCodeSize', () => {
		it('keeps generated-length codes (up to 5) at full size', () => {
			expect(inviteCodeSize('k7qx2')).toContain('text-[28px]');
		});

		it('steps down for 6 to 8 characters so they stay on one line', () => {
			expect(inviteCodeSize('k7qx2a')).toContain('text-[24px]');
			expect(inviteCodeSize('qaround1')).toContain('max-[380px]:text-[16px]');
		});

		it('uses the small size from 9 characters up to the 20-character limit', () => {
			expect(inviteCodeSize('qaround12')).toContain('text-[18px]');
			expect(inviteCodeSize('a'.repeat(20))).toContain('text-[18px]');
		});

		it('treats an empty code as short', () => {
			expect(inviteCodeSize('')).toContain('text-[28px]');
		});
	});

	describe('prompt card footer', () => {
		it('swaps the wordmark for the short label on narrow phones', () => {
			renderWithDnd(<Card cardType={Q} text="Prompt _" id={524} />);
			expect(screen.getByText('PHUCKING CARDS')).toHaveClass('max-[380px]:hidden');
			expect(screen.getByText('PC')).toHaveClass('hidden', 'max-[380px]:inline');
			expect(screen.getByText('Nº 0524')).toBeInTheDocument();
		});
	});

	describe('questionTextSize', () => {
		const ofLength = (n: number) => 'x'.repeat(n);
		it('keeps the full size up to 78 characters', () => {
			expect(questionTextSize(ofLength(78))).toContain('max-[380px]:text-[17px]');
		});
		it('steps down on phones at 79, 103 and 131 characters', () => {
			expect(questionTextSize(ofLength(79))).toContain('max-[380px]:text-[15px]');
			expect(questionTextSize(ofLength(103))).toContain('max-[380px]:text-[14px]');
			expect(questionTextSize(ofLength(131))).toContain('max-[380px]:text-[13px]');
		});
		it('steps down on desktop only for the longest prompts', () => {
			expect(questionTextSize(ofLength(130))).toContain('text-[20px]');
			expect(questionTextSize(ofLength(131))).toContain('text-[18px]');
		});
		it('sizes prompt cards by their text with blanks expanded', () => {
			// 70 characters becomes 88 once the blank is drawn as ten underscores.
			renderWithDnd(<Card cardType={Q} text={`${'x'.repeat(69)}_`} id={2} />);
			expect(document.querySelector('.bg-pink.card-text')).toHaveClass('max-[380px]:text-[15px]');
		});
	});

	it('shows no print number on internal cards like the haiku prompt', () => {
		renderWithDnd(<Card cardType={Q} text="Make a Haiku." id={-999} numAnswers={3} />);
		expect(screen.queryByText(/Nº/)).toBeNull();
	});
});
