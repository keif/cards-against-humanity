import { beforeAll, describe, expect, it, vi } from 'vitest';

// A stand-in socket whose events the tests fire by hand.
const handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
const fakeSocket = {
	connected: false,
	id: 'sock-1',
	io: { opts: { transports: ['websocket', 'polling'] as string[] } },
	on: vi.fn((event: string, handler: (...args: unknown[]) => void) => { (handlers[event] ??= []).push(handler); }),
	off: vi.fn(),
	emit: vi.fn(),
};
const fire = (event: string, ...args: unknown[]) => handlers[event]?.forEach(handler => handler(...args));

const openSocket = vi.fn((..._args: unknown[]) => fakeSocket);
vi.mock('socket.io-client', () => ({ default: (...args: unknown[]) => openSocket(...args) }));
vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ sessionID: 's' }) })));

const api = await import('./api');

const setVisibility = (state: 'visible' | 'hidden') => {
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
	document.dispatchEvent(new Event('visibilitychange'));
};

describe('reconnect handling', () => {
	const resync = vi.fn();
	const connection: boolean[] = [];

	beforeAll(async () => {
		api.onResync(resync);
		api.onConnectionChange(value => connection.push(value));
		api.startGame('party1'); // first use opens the socket
		await vi.waitFor(() => expect(fakeSocket.emit).toHaveBeenCalledWith('startGame', 'party1'));
	});

	it('fetches the session cookie, then opens the socket on websocket with a polling fallback', () => {
		// Polling first meant an upgrade, and a websocket that closed mid-upgrade froze the client.
		expect(vi.mocked(fetch).mock.calls[0][0]).toMatch(/\/session$/);
		expect(openSocket).toHaveBeenCalledTimes(1);
		expect(openSocket.mock.calls[0][1]).toMatchObject({
			transports: ['websocket', 'polling'],
			tryAllTransports: true,
			withCredentials: true,
		});
	});

	it('keeps websocket first when a connection attempt errors, as it does while the server is down', () => {
		fire('connect_error', new Error('websocket error'));
		expect(fakeSocket.io.opts.transports).toEqual(['websocket', 'polling']);
	});

	it('retries on polling alone after a connect timeout, since a hanging websocket never errors', () => {
		fire('connect_error', new Error('timeout'));
		expect(fakeSocket.io.opts.transports).toEqual(['polling']);
		fakeSocket.io.opts.transports = ['websocket', 'polling'];
	});

	it('does not refetch on the first connection', () => {
		fakeSocket.connected = true;
		fire('connect');
		expect(resync).not.toHaveBeenCalled();
		expect(connection).toEqual([true]);
	});

	it('reports a dropped connection, then refetches once it reconnects', () => {
		fakeSocket.connected = false;
		fire('disconnect', 'transport close');
		expect(connection).toEqual([true, false]);
		fakeSocket.connected = true;
		fire('connect');
		expect(connection).toEqual([true, false, true]);
		expect(resync).toHaveBeenCalledTimes(1);
	});

	it('refetches when the page becomes visible again, but not while offline or hidden', () => {
		resync.mockClear();
		setVisibility('hidden');
		expect(resync).not.toHaveBeenCalled();
		setVisibility('visible');
		expect(resync).toHaveBeenCalledTimes(1);
		fakeSocket.connected = false; // the reconnect will refetch instead
		setVisibility('visible');
		expect(resync).toHaveBeenCalledTimes(1);
		fakeSocket.connected = true;
	});

	it('stops calling a handler once it unsubscribes', () => {
		const other = vi.fn();
		const stop = api.onResync(other);
		stop();
		fire('connect');
		expect(other).not.toHaveBeenCalled();
	});

	it('asks for state without adding listeners', () => {
		fakeSocket.on.mockClear();
		api.requestLobbyState('party1');
		api.requestPlayerRoundState('party1');
		expect(fakeSocket.emit).toHaveBeenCalledWith('getLobbyState', 'party1');
		expect(fakeSocket.emit).toHaveBeenCalledWith('getPlayerRoundState', 'party1');
		expect(fakeSocket.on).not.toHaveBeenCalled();
	});

	it('removes the lobby listeners it adds', () => {
		const stop = api.getLobbyState('party1', vi.fn());
		const stopUpdates = api.newLobbyState('party1');
		const lobbyHandler = fakeSocket.on.mock.calls.find(([event]) => event === 'getLobbyState')?.[1];
		const updateHandler = fakeSocket.on.mock.calls.find(([event]) => event === 'newLobbyState')?.[1];
		stop();
		stopUpdates();
		expect(fakeSocket.off).toHaveBeenCalledWith('getLobbyState', lobbyHandler);
		expect(fakeSocket.off).toHaveBeenCalledWith('newLobbyState', updateHandler);
	});
});

describe('deck requests', () => {
	const reply = (status: number, body: string) => vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { status }));

	it('sends the edit key in the body, never in the address', async () => {
		reply(200, '{"success":true}');
		await api.updateDeck('0123456789abcdef', 'secret-key', { title: 'T', prompts: ['Q'], answers: [] });
		const [url, options] = vi.mocked(fetch).mock.lastCall!;
		expect(url).toMatch(/\/api\/decks\/0123456789abcdef$/);
		expect(options).toMatchObject({ method: 'POST', credentials: 'include' });
		expect(JSON.parse(options!.body as string)).toEqual({ title: 'T', prompts: ['Q'], answers: [], editKey: 'secret-key' });
	});

	it('gives the server\'s reason, or a plain one when there is none', async () => {
		reply(404, '{"error":"No deck here."}');
		await expect(api.getDeck('x')).rejects.toThrow('No deck here.');
		reply(502, '<html>Bad gateway</html>');
		await expect(api.getDeck('x')).rejects.toThrow('Something went wrong. Try again.');
		vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(api.getDeck('x')).rejects.toThrow('Couldn\'t reach the server');
	});

	it('can\'t be steered to another address by a deck id', async () => {
		reply(404, '{"error":"No deck here."}');
		await api.getDeck('../cards/x?y').catch(() => undefined);
		expect(vi.mocked(fetch).mock.lastCall![0]).toMatch(/\/api\/decks\/\.\.%2Fcards%2Fx%3Fy$/);
	});
});

describe('watching a turn game', () => {
	it.each([['watchEights', 'getEightsState'], ['watchFish', 'getFishState']] as const)('%s asks at once, again whenever the game changes, and not after it stops', async (watch, request) => {
		const asks = () => fakeSocket.emit.mock.calls.filter(([event]) => event === request);
		const cb = vi.fn();
		const stop = api[watch]('party8', cb);
		expect(asks()).toEqual([[request, 'party8']]);
		fire('newGameState');
		expect(asks()).toHaveLength(2);
		fire(request, null);
		expect(cb).toHaveBeenCalledWith(null);
		stop();
		const removed = fakeSocket.off.mock.calls.map(([event]) => event);
		expect(removed).toEqual(expect.arrayContaining([request, 'newGameState']));
	});
});
