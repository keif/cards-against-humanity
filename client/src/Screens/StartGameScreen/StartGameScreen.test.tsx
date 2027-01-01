import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { DEFAULT_CARD_RULES, DEFAULT_GAME_CONFIG, type LobbyStateResponse } from '@/types';

// Capture the lobby callback so tests can replay server broadcasts.
let lobbyCallback: ((response: LobbyStateResponse) => void) | undefined;
const joinParty = vi.fn();
let resyncHandler: (() => void) | undefined;
const requestLobbyState = vi.fn();
const stopLobbyUpdates = vi.fn();
const leaveParty = vi.fn();
let serverErrorHandler: ((message: string) => void) | undefined;
let rulesIgnoredHandler: (() => void) | undefined;

let gameStartedHandler: ((data: { partyCode: string }) => void) | undefined;
const trackEvent = vi.fn();
vi.mock('@/utils/analytics', () => ({ trackEvent: (...args: unknown[]) => trackEvent(...args) }));

const removePlayer = vi.fn();

vi.mock('@/api', () => ({
	getCommunityPackCount: () => Promise.resolve({ answers: 0, prompts: 0 }),
	getLobbyState: (_code: string, cb: (response: LobbyStateResponse) => void) => { lobbyCallback = cb; return () => { lobbyCallback = undefined; }; },
	newLobbyState: () => stopLobbyUpdates,
	leaveParty: (...args: unknown[]) => leaveParty(...args),
	joinParty: (...args: unknown[]) => joinParty(...args),
	removePlayer: (...args: unknown[]) => removePlayer(...args),
	startGame: vi.fn(),
	onGameStarted: (handler: (data: { partyCode: string }) => void) => { gameStartedHandler = handler; },
	offGameStarted: vi.fn(),
	onResync: (handler: () => void) => { resyncHandler = handler; return () => { resyncHandler = undefined; }; },
	requestLobbyState: (...args: unknown[]) => requestLobbyState(...args),
	onServerError: (handler: (message: string) => void) => { serverErrorHandler = handler; return () => { serverErrorHandler = undefined; }; },
	onHouseRulesIgnored: (handler: () => void) => { rulesIgnoredHandler = handler; return () => { rulesIgnoredHandler = undefined; }; },
}));

const { default: StartGameScreen } = await import('./StartGameScreen');

const renderLobby = (state?: unknown) => render(
	<DndProvider backend={HTML5Backend}>
		<MemoryRouter initialEntries={[{ pathname: '/join/qaround1', state }]}>
			<Routes>
				<Route path="/join/:partyCode" element={<StartGameScreen />} />
				<Route path="/:partyCode" element={<p>In the game</p>} />
				<Route path="/eights/:partyCode" element={<p>In Crazy Eights</p>} />
				<Route path="/fish/:partyCode" element={<p>In Go Fish</p>} />
			</Routes>
		</MemoryRouter>
	</DndProvider>
);

const broadcast = (response: LobbyStateResponse) => act(() => lobbyCallback?.(response));

describe('StartGameScreen lobby', () => {
	beforeEach(() => {
		lobbyCallback = undefined;
		joinParty.mockClear();
	});

	it('keeps the typed name when another player joins before you do', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: ['Alice'] });

		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Cat');
		broadcast({ currentPlayer: null, players: ['Alice', 'Bob'] });

		const join = screen.getByRole('button', { name: 'Join party' });
		expect(join).toBeEnabled();
		await userEvent.click(join);
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({ name: 'Cat', partyCode: 'qaround1' }));
	});

	it('keeps Join disabled until a name is typed, even after broadcasts', () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: ['Alice', 'Bob'] });
		expect(screen.getByRole('button', { name: 'Join party' })).toBeDisabled();
	});

	it('uses the server\'s name once the player has joined', () => {
		renderLobby();
		broadcast({ currentPlayer: { name: 'Cat', pID: 3 }, players: ['Alice', 'Bob', 'Cat'] });
		expect(screen.getByText('Cat')).toBeInTheDocument();
		expect(screen.queryByPlaceholderText('Enter Name Here')).toBeNull();
	});
});

describe('StartGameScreen after a reconnect', () => {
	beforeEach(() => {
		lobbyCallback = undefined;
		resyncHandler = undefined;
		requestLobbyState.mockClear();
	});

	it('asks for the lobby again when the connection comes back', () => {
		renderLobby();
		expect(resyncHandler).toBeDefined();
		act(() => resyncHandler?.());
		expect(requestLobbyState).toHaveBeenCalledWith('qaround1');
	});

	it('stops listening when the lobby closes, so a later reply cannot navigate', () => {
		const { unmount } = renderLobby();
		unmount();
		expect(resyncHandler).toBeUndefined();
		expect(lobbyCallback).toBeUndefined();
		expect(stopLobbyUpdates).toHaveBeenCalled();
		// The tab no longer counts as present, so an absent host can't block the start.
		expect(leaveParty).toHaveBeenCalledWith('qaround1');
	});

	it('sends a joined player into a game that started while they were offline', async () => {
		renderLobby();
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: { name: 'Cath', pID: 2 }, started: true });
		expect(screen.getByText('In the game')).toBeInTheDocument();
	});

	it('keeps someone who has not joined in the lobby, even once the game has started', async () => {
		renderLobby();
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: null, started: true });
		expect(screen.queryByText('In the game')).toBeNull();
	});
});

describe('StartGameScreen host controls', () => {
	beforeEach(() => {
		lobbyCallback = undefined;
	});

	it('shows Start only to the host the server names', async () => {
		renderLobby();
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: { name: 'Alice', pID: 0 }, isHost: true, hostName: 'Alice' });
		expect(screen.getByRole('button', { name: 'Start the game' })).toBeEnabled();
		expect(screen.queryByText(/Waiting for/)).toBeNull();
	});

	it('tells everyone else who will start the game', async () => {
		renderLobby();
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: { name: 'Bob', pID: 1 }, isHost: false, hostName: 'Alice' });
		expect(screen.queryByRole('button', { name: 'Start the game' })).toBeNull();
		expect(screen.getByRole('status')).toHaveTextContent('Waiting for Alice to start the game.');
	});

	it('hands the Start button over when the host leaves', async () => {
		renderLobby();
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: { name: 'Bob', pID: 1 }, isHost: false, hostName: 'Alice' });
		await broadcast({ players: ['Alice', 'Bob', 'Cath'], currentPlayer: { name: 'Bob', pID: 1 }, isHost: true, hostName: 'Bob' });
		expect(screen.getByRole('button', { name: 'Start the game' })).toBeInTheDocument();
	});

	it('offers house rules before the first player joins, and not once they have', async () => {
		renderLobby();
		await broadcast({ exists: true, currentPlayer: null, players: [] });
		expect(screen.getByRole('button', { name: /house rules/i })).toBeInTheDocument();
		// The server only takes rules with the first join, so a button after that could change nothing.
		await broadcast({ players: ['Alice'], currentPlayer: { name: 'Alice', pID: 0 }, isHost: true, hostName: 'Alice' });
		expect(screen.queryByRole('button', { name: /house rules/i })).toBeNull();
	});

	it('shows a host name as text, not markup', async () => {
		renderLobby();
		await broadcast({ players: ['<b>x</b>', 'Bob', 'Cath'], currentPlayer: { name: 'Bob', pID: 1 }, isHost: false, hostName: '<img src=x onerror=alert(1)>' });
		expect(screen.getByRole('status')).toHaveTextContent('Waiting for <img src=x onerror=alert(1)> to start the game.');
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});
});

describe('StartGameScreen server errors', () => {
	const fullDeck = "There aren't enough answer cards left to deal you a hand. Start a new party with more packs to play.";

	beforeEach(() => {
		lobbyCallback = undefined;
		joinParty.mockClear();
	});

	it('tells the player why their join was refused', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: ['Alice'] });
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Cat');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
		act(() => serverErrorHandler?.(fullDeck));
		expect(screen.getByRole('alert')).toHaveTextContent(fullDeck);
		// Still not joined, so they can try again.
		expect(screen.getByRole('button', { name: 'Join party' })).toBeEnabled();
	});

	it('clears the message when the player tries again', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		act(() => serverErrorHandler?.(fullDeck));
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Cat');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows a server message as text, not markup', () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		act(() => serverErrorHandler?.('<img src=x onerror=alert(1)>'));
		expect(screen.getByRole('alert')).toHaveTextContent('<img src=x onerror=alert(1)>');
		expect(document.querySelector('img[src="x"]')).toBeNull();
	});

	it('stops listening when the lobby closes', () => {
		const { unmount } = renderLobby();
		unmount();
		expect(serverErrorHandler).toBeUndefined();
	});
});

describe('StartGameScreen for a code no party has', () => {
	beforeEach(() => {
		lobbyCallback = undefined;
	});

	it('says so instead of showing an empty lobby, and offers a way out', () => {
		renderLobby();
		broadcast({ exists: false, currentPlayer: null, players: [] });
		expect(screen.getByRole('alert')).toHaveTextContent('No party with the code qaround1');
		expect(screen.queryByPlaceholderText('Enter Name Here')).toBeNull();
		expect(screen.getByRole('link', { name: 'Try another code' })).toHaveAttribute('href', '/join');
		expect(screen.getByRole('link', { name: 'Start a new party' })).toHaveAttribute('href', '/');
	});

	it('shows the lobby for a reserved party nobody has joined yet', () => {
		renderLobby();
		broadcast({ exists: true, currentPlayer: null, players: [] });
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByPlaceholderText('Enter Name Here')).toBeInTheDocument();
	});

	it('treats a reply without the flag as an existing party', () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		expect(screen.getByPlaceholderText('Enter Name Here')).toBeInTheDocument();
	});
});

describe('StartGameScreen house rules button', () => {
	beforeEach(() => {
		lobbyCallback = undefined;
	});

	it('says rules are set once the host picks Serious Business', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.click(screen.getByRole('button', { name: /Set house rules/ }));
		await userEvent.click(await screen.findByRole('radio', { name: /Serious Business/ }));
		await userEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
		expect(screen.getByRole('button', { name: /House rules set/ })).toBeInTheDocument();
	});

	it('still sends saved rules when someone else joins first, so the server can say they were dropped', async () => {
		joinParty.mockClear();
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.click(screen.getByRole('button', { name: /Set house rules/ }));
		await userEvent.click(await screen.findByRole('radio', { name: /Serious Business/ }));
		await userEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

		broadcast({ currentPlayer: null, players: ['Bob'] });
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Cat');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));

		const sent = joinParty.mock.calls[0][0];
		expect(sent.gameConfig?.enabledRules?.seriousBusiness).toBe(true);
	});

	it('sends no rules when none were saved', async () => {
		joinParty.mockClear();
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Cat');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));

		expect(joinParty.mock.calls[0][0].gameConfig).toBeUndefined();
	});

	it('tells the player their rules were not used', async () => {
		renderLobby();
		broadcast({ currentPlayer: { name: 'Cat', pID: 1 }, players: ['Bob', 'Cat'], hostName: 'Bob' });
		expect(screen.queryByText(/Yours weren't used/)).toBeNull();

		act(() => rulesIgnoredHandler?.());
		expect(screen.getByText("Someone else joined first, so their house rules apply. Yours weren't used.").closest('p')).toHaveAttribute('role', 'status');
	});
});

describe('StartGameScreen removing players', () => {
	// Two players called Bob: only their IDs tell them apart.
	const lobby: LobbyStateResponse = {
		currentPlayer: { name: 'Alice', pID: 0 }, players: ['Alice', 'Bob', 'Bob'], playerIDs: [0, 2, 5], isHost: true, hostName: 'Alice',
	};

	beforeEach(() => {
		lobbyCallback = undefined;
		removePlayer.mockClear();
	});

	it('lets the host remove anyone but themselves, after confirming', async () => {
		renderLobby();
		broadcast(lobby);
		expect(screen.queryByRole('button', { name: 'Remove Alice' })).toBeNull();
		await userEvent.click(screen.getAllByRole('button', { name: 'Remove Bob' })[1]);
		expect(removePlayer).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Remove them' }));
		expect(removePlayer).toHaveBeenCalledWith('qaround1', 5, expect.any(Function));
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it('removes nobody when the host cancels', async () => {
		renderLobby();
		broadcast(lobby);
		await userEvent.click(screen.getAllByRole('button', { name: 'Remove Bob' })[0]);
		await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(removePlayer).not.toHaveBeenCalled();
	});

	it('closes the confirmation if that player leaves the list first', async () => {
		renderLobby();
		broadcast(lobby);
		await userEvent.click(screen.getAllByRole('button', { name: 'Remove Bob' })[1]);
		broadcast({ ...lobby, players: ['Alice', 'Bob'], playerIDs: [0, 2] });
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it('does not bring the confirmation back when hosting passes away and returns', async () => {
		renderLobby();
		broadcast(lobby);
		await userEvent.click(screen.getAllByRole('button', { name: 'Remove Bob' })[0]);
		broadcast({ ...lobby, isHost: false });
		broadcast(lobby);
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it('shows no Remove buttons to anyone else', () => {
		renderLobby();
		broadcast({ ...lobby, currentPlayer: { name: 'Bob', pID: 2 }, isHost: false });
		expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
	});

	it('shows why a removal was refused', async () => {
		renderLobby();
		broadcast(lobby);
		await userEvent.click(screen.getAllByRole('button', { name: 'Remove Bob' })[0]);
		await userEvent.click(screen.getByRole('button', { name: 'Remove them' }));
		act(() => removePlayer.mock.calls[0][2]('Only the host can remove players.'));
		expect(screen.getByRole('alert')).toHaveTextContent('Only the host can remove players.');
	});

	it('tells the lobby who was removed, as plain text', () => {
		renderLobby();
		broadcast({ ...lobby, notice: '<img src=x onerror=alert(1)> was removed by the host.' });
		expect(screen.getByText('<img src=x onerror=alert(1)> was removed by the host.')).toBeInTheDocument();
	});

	it('tells a removed player, with no way to rejoin', () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [], playerIDs: [], exists: true, removed: true });
		expect(screen.getByRole('alert')).toHaveTextContent(/The host removed you/);
		expect(screen.queryByPlaceholderText('Enter Name Here')).toBeNull();
		expect(screen.getByRole('link', { name: 'Start a new party' })).toHaveAttribute('href', '/');
	});
});

describe('StartGameScreen with a custom deck', () => {
	const deck = { id: '0123456789abcdef', title: 'Our <b>chat</b>', only: true };
	const empty: LobbyStateResponse = { currentPlayer: null, players: [] };
	const joinAs = async (name: string) => {
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), name);
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
	};

	beforeEach(() => {
		lobbyCallback = undefined;
		joinParty.mockClear();
		trackEvent.mockClear();
	});

	it('names the deck before joining and sends it with the join', async () => {
		renderLobby({ deck });
		broadcast(empty);
		expect(screen.getByText('Our <b>chat</b>')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'See the cards' })).toHaveAttribute('href', '/decks/0123456789abcdef');
		await joinAs('Cat');
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({
			gameConfig: { ...DEFAULT_GAME_CONFIG, deckID: deck.id, deckOnly: true },
		}));
	});

	it('keeps the deck when the house rules are reset', async () => {
		renderLobby({ deck });
		broadcast(empty);
		await userEvent.click(screen.getByRole('button', { name: /Set house rules/ }));
		await userEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
		await userEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
		await joinAs('Cat');
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({
			gameConfig: expect.objectContaining({ deckID: deck.id, deckOnly: true }),
		}));
	});

	it('can drop the deck, e.g. after the server refuses it', async () => {
		renderLobby({ deck });
		broadcast(empty);
		await userEvent.click(screen.getByRole('button', { name: 'Play without this deck' }));
		expect(screen.queryByText(deck.title)).toBeNull();
		await joinAs('Cat');
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({ gameConfig: undefined }));
	});

	it('shows everyone the deck the server says is in play, not the one picked here', () => {
		renderLobby({ deck });
		broadcast({ currentPlayer: null, players: ['Alice'], deck: { ...deck, title: 'Alice\'s deck', only: false } });
		expect(screen.getByText('Alice\'s deck')).toBeInTheDocument();
		expect(screen.queryByText(deck.title)).toBeNull();
		expect(screen.getByText(/mixed with the base game/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Play without this deck' })).toBeNull();
	});

	it.each([
		['none', undefined],
		['mixed', { ...deck, only: false }],
		['only', deck],
	])('counts a started game as %s, without the deck\'s id or title', async (mode, partyDeck) => {
		renderLobby();
		broadcast({ currentPlayer: { name: 'Cat', pID: 0 }, players: ['Cat', 'Bo', 'Al'], playerIDs: [0, 1, 2], isHost: true, deck: partyDeck });
		await userEvent.click(screen.getByRole('button', { name: 'Start the game' }));
		act(() => gameStartedHandler?.({ partyCode: 'qaround1' }));
		expect(trackEvent).toHaveBeenCalledWith('game_started', { game: 'prompts', players: 3, deck: mode });
	});
});

describe('StartGameScreen game choice', () => {
	beforeEach(() => { joinParty.mockClear(); trackEvent.mockClear(); });
	const eightsLobby = (overrides: Partial<LobbyStateResponse> = {}): LobbyStateResponse => ({
		game: 'crazyEights', players: ['Alice', 'Bob'], playerIDs: [0, 1], currentPlayer: { name: 'Alice', pID: 0 }, isHost: true, hostName: 'Alice', ...overrides,
	});

	it('lets the first player pick Crazy Eights, which has no house rules', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		expect(screen.getByRole('radio', { name: /Phucking Cards/ })).toBeChecked();
		await userEvent.click(screen.getByRole('radio', { name: /Crazy Eights/ }));
		expect(screen.queryByRole('button', { name: /house rules/ })).toBeNull();
		expect(screen.getByText(/at least 2 people/)).toBeInTheDocument();
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({ gameConfig: expect.objectContaining({ game: 'crazyEights' }) }));
	});

	it('goes back to the original game, with its house rules', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.click(screen.getByRole('radio', { name: /Crazy Eights/ }));
		await userEvent.click(screen.getByRole('radio', { name: /Phucking Cards/ }));
		expect(screen.getByRole('button', { name: /house rules/ })).toBeInTheDocument();
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
		expect(joinParty).toHaveBeenCalledWith({ name: 'Alice', partyCode: 'qaround1', gameConfig: undefined });
	});

	it('offers no choice with a deck picked, or once someone has joined', () => {
		const { unmount } = renderLobby({ deck: { id: '0123456789abcdef', title: 'Office jokes', only: false } });
		broadcast({ currentPlayer: null, players: [] });
		expect(screen.queryByRole('radio')).toBeNull();
		unmount();
		renderLobby();
		broadcast(eightsLobby({ currentPlayer: null, players: ['Alice'] }));
		expect(screen.queryByRole('radio')).toBeNull();
		expect(screen.getByText('Crazy Eights')).toBeInTheDocument();
	});

	it.each([['prompts', true], ['crazyEights', false]] as const)('when someone else joined first with %s, says the pick was not used: %s', async (game, told) => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.click(screen.getByRole('radio', { name: /Crazy Eights/ }));
		broadcast(eightsLobby({ game, currentPlayer: { name: 'Bob', pID: 1 } }));
		act(() => rulesIgnoredHandler?.());
		expect(!!screen.queryByText("Someone else joined first, so their game applies. Yours wasn't used.")).toBe(told);
	});

	describe('changing the Crazy Eights rules', () => {
		const changed = { ...DEFAULT_CARD_RULES, powers: { 8: 'wild', J: 'skip' } } as const;
		const pickSkip = async () => {
			renderLobby();
			broadcast({ currentPlayer: null, players: [] });
			await userEvent.click(screen.getByRole('radio', { name: /Crazy Eights/ }));
			await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Skip card' }), 'Jacks');
		};

		it('says what they mean before joining, and sends them with the join', async () => {
			await pickSkip();
			expect(screen.getByText(/Jacks skip the next player\./)).toBeInTheDocument();
			await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
			await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
			expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({ gameConfig: expect.objectContaining({ game: 'crazyEights', cardRules: changed }) }));
		});

		it('is only offered for Crazy Eights, to the first player', async () => {
			await pickSkip();
			await userEvent.click(screen.getByRole('radio', { name: /Go Fish/ }));
			expect(screen.queryByRole('combobox', { name: 'Skip card' })).toBeNull();
			await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
			await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
			expect(joinParty.mock.lastCall![0].gameConfig).not.toHaveProperty('cardRules');
			broadcast(eightsLobby({ cardRules: changed }));
			expect(screen.queryByRole('combobox', { name: 'Skip card' })).toBeNull();
		});

		it('shows the party\'s rules to everyone else in the lobby', () => {
			renderLobby();
			broadcast(eightsLobby({ currentPlayer: null, cardRules: changed }));
			expect(screen.getByText(/Jacks skip the next player\./)).toBeInTheDocument();
		});

		it('says so when someone else got in first with the same game', async () => {
			await pickSkip();
			broadcast(eightsLobby({ currentPlayer: { name: 'Bob', pID: 1 }, cardRules: DEFAULT_CARD_RULES }));
			act(() => rulesIgnoredHandler?.());
			expect(screen.getByText('Someone else joined first, so their rules apply. Yours weren\'t used.')).toBeInTheDocument();
		});

		it('starts with the game from a link, which can still be changed', async () => {
			renderLobby({ cardRules: { ...changed, name: 'Jacked up' } });
			broadcast({ currentPlayer: null, players: [] });
			expect(screen.getByRole('radio', { name: /Crazy Eights/ })).toBeChecked();
			expect(screen.getByRole('textbox', { name: 'Name your game' })).toHaveValue('Jacked up');
			await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Skip card' }), 'Queens');
			await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
			await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
			expect(joinParty.mock.lastCall![0].gameConfig).toMatchObject({ game: 'crazyEights', cardRules: { name: 'Jacked up', powers: { 8: 'wild', Q: 'skip' } } });
		});

		it('says what the party\'s game is called, as plain text', () => {
			const { container } = renderLobby();
			broadcast(eightsLobby({ currentPlayer: null, cardRules: { ...changed, name: '<img src=x>' } }));
			expect(screen.getByText('<img src=x>').closest('p')).toHaveTextContent('Playing <img src=x>, a kind of Crazy Eights');
			expect(container.querySelector('img[src=x]')).toBeNull();
		});

		it('says so when only the name went unused', async () => {
			renderLobby({ cardRules: { ...DEFAULT_CARD_RULES, name: 'Mine' } });
			broadcast(eightsLobby({ currentPlayer: { name: 'Bob', pID: 1 }, cardRules: DEFAULT_CARD_RULES }));
			act(() => rulesIgnoredHandler?.());
			expect(screen.getByText('Someone else joined first, so their rules apply. Yours weren\'t used.')).toBeInTheDocument();
		});

		it('counts a start from a link, without the name', async () => {
			renderLobby({ cardRules: { ...changed, name: 'Jacked up' } });
			broadcast(eightsLobby({ cardRules: { ...changed, name: 'Jacked up' } }));
			await userEvent.click(screen.getByRole('button', { name: 'Start the game' }));
			act(() => gameStartedHandler?.({ partyCode: 'qaround1' }));
			expect(trackEvent).toHaveBeenLastCalledWith('game_started', { game: 'crazyEights', players: 2, deck: 'none', rules: 'shared' });
		});

		it('counts the start as one with changed rules, and nothing about them', async () => {
			renderLobby();
			broadcast(eightsLobby({ cardRules: changed }));
			await userEvent.click(screen.getByRole('button', { name: 'Start the game' }));
			act(() => gameStartedHandler?.({ partyCode: 'qaround1' }));
			expect(trackEvent).toHaveBeenCalledWith('game_started', { game: 'crazyEights', players: 2, deck: 'none', rules: 'changed' });
		});
	});

	it('starts with 2 players, without a TV link', () => {
		renderLobby();
		broadcast(eightsLobby({ players: ['Alice'], playerIDs: [0] }));
		expect(screen.getByRole('button', { name: 'Start the game' })).toBeDisabled();
		expect(screen.getByText('Need at least 2 players to start game')).toBeInTheDocument();
		broadcast(eightsLobby());
		expect(screen.getByRole('button', { name: 'Start the game' })).toBeEnabled();
		expect(screen.queryByText(/Got a TV/)).toBeNull();
	});

	it('goes to the Crazy Eights table on start, and counts the start as that game', async () => {
		renderLobby();
		broadcast(eightsLobby());
		await userEvent.click(screen.getByRole('button', { name: 'Start the game' }));
		act(() => gameStartedHandler?.({ partyCode: 'qaround1' }));
		expect(screen.getByText('In Crazy Eights')).toBeInTheDocument();
		expect(trackEvent).toHaveBeenCalledWith('game_started', { game: 'crazyEights', players: 2, deck: 'none' });
	});

	it('sends a player who missed the start to the Crazy Eights table', () => {
		renderLobby();
		broadcast(eightsLobby({ started: true }));
		expect(screen.getByText('In Crazy Eights')).toBeInTheDocument();
	});

	it('lets the first player pick Go Fish, and goes to its table on start', async () => {
		renderLobby();
		broadcast({ currentPlayer: null, players: [] });
		await userEvent.click(screen.getByRole('radio', { name: /Go Fish/ }));
		expect(screen.queryByRole('button', { name: /house rules/ })).toBeNull();
		await userEvent.type(screen.getByPlaceholderText('Enter Name Here'), 'Alice');
		await userEvent.click(screen.getByRole('button', { name: 'Join party' }));
		expect(joinParty).toHaveBeenCalledWith(expect.objectContaining({ gameConfig: expect.objectContaining({ game: 'goFish' }) }));
		broadcast(eightsLobby({ game: 'goFish' }));
		await userEvent.click(screen.getByRole('button', { name: 'Start the game' }));
		act(() => gameStartedHandler?.({ partyCode: 'qaround1' }));
		expect(screen.getByText('In Go Fish')).toBeInTheDocument();
		expect(trackEvent).toHaveBeenCalledWith('game_started', { game: 'goFish', players: 2, deck: 'none' });
	});
});
