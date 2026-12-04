import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SubmitCardsScreen from './SubmitCardsScreen';

// The server answers a duplicate with the existing card's text as stored, entities and all.
const answerDuplicate = (text: string) => vi.spyOn(globalThis, 'fetch').mockResolvedValue(
	new Response(JSON.stringify({ error: 'This card already exists', duplicate: { id: 7, text, source: 'Base' } }), { status: 409 })
);

const submit = async (text: string) => {
	render(<MemoryRouter><SubmitCardsScreen /></MemoryRouter>);
	await userEvent.type(screen.getByLabelText('Card Text'), text);
	await userEvent.click(screen.getByRole('button', { name: /submit card/i }));
};

describe('SubmitCardsScreen duplicate warning', () => {
	afterEach(() => vi.restoreAllMocks());

	it('shows the existing card as readable text, not HTML codes', async () => {
		answerDuplicate('Being a motherfucking sorcerer&trade; &#34;for real&#34; &amp; more.');
		await submit('Being a sorcerer');
		expect(await screen.findByText('"Being a motherfucking sorcerer™ "for real" & more."')).toBeInTheDocument();
	});

	it('shows markup in the existing card as text, never as HTML', async () => {
		answerDuplicate('<img src=x onerror=alert(1)>Lies<br>');
		await submit('Lies');
		expect(await screen.findByText('"Lies"')).toBeInTheDocument();
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});

	it('copes with a duplicate that has empty text', async () => {
		answerDuplicate('');
		await submit('Anything');
		expect(await screen.findByText('This card already exists:')).toBeInTheDocument();
		expect(screen.getByText('""')).toBeInTheDocument();
	});
});
