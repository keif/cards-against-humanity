import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createParty } from '@/api';
import PlayScreen from './PlayScreen';

vi.mock('@/api', () => ({ createParty: vi.fn() }));
const trackEvent = vi.fn();
vi.mock('@/utils/analytics', () => ({ trackEvent: (...args: unknown[]) => trackEvent(...args) }));

const Lobby = () => { const { pathname, state } = useLocation(); return <p>{pathname} {JSON.stringify(state)}</p>; };
const open = (hash: string) => render(
	<MemoryRouter initialEntries={[`/play${hash}`]}>
		<Routes>
			<Route path="/play" element={<PlayScreen />} />
			<Route path="/join/:partyCode" element={<Lobby />} />
		</Routes>
	</MemoryRouter>
);
const GAME = '#name=Twos+are+hell&wild=8&drawTwo=2&draws=3&to=50';
const start = () => userEvent.click(screen.getByRole('button', { name: 'Start a party with this game' }));

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(createParty).mockResolvedValue('k7qxmz');
});

describe('PlayScreen', () => {
	it('shows what the game is called and how it goes, without starting anything', () => {
		open(GAME);
		expect(screen.getByRole('heading', { name: 'Twos are hell' })).toBeInTheDocument();
		expect(screen.getByText('2s make the next player draw two and miss their turn.')).toBeInTheDocument();
		expect(createParty).not.toHaveBeenCalled();
	});

	it('starts a party with the game, and counts it without saying which', async () => {
		open(GAME);
		await start();
		expect(await screen.findByText(`/join/k7qxmz ${JSON.stringify({ cardRules: { name: 'Twos are hell', powers: { 2: 'drawTwo', 8: 'wild' }, maxDraws: 3, playTo: 50 } })}`)).toBeInTheDocument();
		expect(trackEvent.mock.calls).toEqual([['party_created']]);
	});

	it('says so when the party can\'t be made, and lets them try again', async () => {
		vi.mocked(createParty).mockRejectedValueOnce(new Error('x'));
		open(GAME);
		await start();
		expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t start a party. Check your connection and try again.');
		await start();
		expect(await screen.findByText(/^\/join\/k7qxmz/)).toBeInTheDocument();
	});

	it('gives a game with no name a plain title', () => {
		open('#wild=8&draws=5&to=100');
		expect(screen.getByRole('heading', { level: 1, name: 'A Crazy Eights game' })).toBeInTheDocument();
	});

	it('shows a name with HTML in it as text', () => {
		const { container } = open(`#name=${encodeURIComponent('<img src=x onerror=alert(1)>')}&draws=5&to=100`);
		expect(screen.getByRole('heading', { name: '<img src=x onerror=alert(1)>' })).toBeInTheDocument();
		expect(container.querySelector('img[src=x]')).toBeNull();
	});

	it.each(['', '#wild=8'])('explains a broken link (%j) and offers a way on', hash => {
		open(hash);
		expect(screen.getByRole('alert')).toHaveTextContent('This link is incomplete');
		expect(screen.queryByRole('button', { name: /Start a party/ })).toBeNull();
		expect(screen.getByRole('link', { name: 'Start a new party' })).toHaveAttribute('href', '/');
	});
});
