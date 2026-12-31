import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import WhatsNewScreen from './WhatsNewScreen';

describe('WhatsNewScreen', () => {
	beforeEach(() => {
		render(<MemoryRouter><WhatsNewScreen /></MemoryRouter>);
	});

	it('lists changes newest first, each with a readable date', () => {
		const entries = screen.getAllByRole('article');
		const dates = entries.map(entry => entry.querySelector('time')!);
		const iso = dates.map(date => date.dateTime);
		expect(iso).toEqual([...iso].sort().reverse());
		expect(within(entries[0]).getByRole('heading', { name: 'Make up your own Crazy Eights' })).toBeInTheDocument();
		// The day must not slip in time zones behind UTC.
		expect(dates[0]).toHaveTextContent('December 31, 2026');
	});

	it('links to the deck editor and to how each new game is played', () => {
		expect(screen.getByRole('link', { name: 'Make a deck' })).toHaveAttribute('href', '/decks/new');
		expect(screen.getByRole('link', { name: 'How to play' })).toHaveAttribute('href', '/how-to-play');
	});

	it('presents ideas without promising them, and says where to vote for one', () => {
		const section = screen.getByRole('heading', { name: 'Ideas we\'re considering' }).closest('section')!;
		expect(section).toHaveTextContent('None of these are promised');
		expect(within(section).getAllByRole('listitem')).toHaveLength(4);
		expect(within(section).getByRole('link', { name: 'Tell us on GitHub' }))
			.toHaveAttribute('href', 'https://github.com/keif/cards-against-humanity/issues');
	});
});
