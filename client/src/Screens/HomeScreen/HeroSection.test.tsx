import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const createParty = vi.fn();
vi.mock('@/api', () => ({ createParty: () => createParty() }));

const { default: HeroSection } = await import('./HeroSection');

const Lobby = () => <p>Lobby {useParams().partyCode}</p>;
const renderHero = () => render(
	<MemoryRouter>
		<Routes>
			<Route path="/" element={<HeroSection />} />
			<Route path="/join/:partyCode" element={<Lobby />} />
		</Routes>
	</MemoryRouter>
);

describe('HeroSection', () => {
	beforeEach(() => createParty.mockReset());

	it('asks the server for a code, then opens that party\'s lobby', async () => {
		createParty.mockResolvedValue('k7qxmz');
		renderHero();
		await userEvent.click(screen.getByRole('button', { name: 'Start a party' }));
		expect(createParty).toHaveBeenCalledTimes(1);
		expect(await screen.findByText('Lobby k7qxmz')).toBeInTheDocument();
	});

	it('says which other games there are and links to what\'s new', () => {
		renderHero();
		expect(screen.getByRole('link', { name: 'New: play Crazy Eights or Go Fish, or make up your own rules' }))
			.toHaveAttribute('href', '/whats-new');
	});

	it('does not ask for a code until the button is pressed', async () => {
		renderHero();
		await userEvent.type(screen.getByLabelText('Party code'), 'abc');
		expect(createParty).not.toHaveBeenCalled();
	});

	it('disables the button while waiting, so a double tap makes one party', async () => {
		let resolve: (code: string) => void = () => {};
		createParty.mockReturnValue(new Promise<string>(r => { resolve = r; }));
		renderHero();
		const button = screen.getByRole('button', { name: 'Start a party' });
		await userEvent.click(button);
		expect(screen.getByRole('button', { name: 'Starting…' })).toBeDisabled();
		await userEvent.click(screen.getByRole('button', { name: 'Starting…' }));
		expect(createParty).toHaveBeenCalledTimes(1);
		resolve('k7qxmz');
		expect(await screen.findByText('Lobby k7qxmz')).toBeInTheDocument();
	});

	it('says so and lets the player retry when the server can\'t make a party', async () => {
		createParty.mockRejectedValueOnce(new Error('Failed to create a party')).mockResolvedValueOnce('k7qxmz');
		renderHero();
		await userEvent.click(screen.getByRole('button', { name: 'Start a party' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t start a party');
		expect(screen.getByLabelText('Party code')).not.toHaveAttribute('aria-invalid');
		await userEvent.click(screen.getByRole('button', { name: 'Start a party' }));
		expect(await screen.findByText('Lobby k7qxmz')).toBeInTheDocument();
	});

	it('shows an error for input that is not a party code', async () => {
		renderHero();
		await userEvent.type(screen.getByLabelText('Party code'), '<script>');
		await userEvent.click(screen.getByRole('button', { name: 'Join' }));

		expect(screen.getByRole('alert')).toHaveTextContent('doesn\'t look like a party code');
	});

	it('joins a typed code in lowercase', async () => {
		renderHero();
		await userEvent.type(screen.getByLabelText('Party code'), 'K7QXMZ');
		await userEvent.click(screen.getByRole('button', { name: 'Join' }));
		expect(await screen.findByText('Lobby k7qxmz')).toBeInTheDocument();
	});
});
