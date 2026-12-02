import { beforeAll, describe, expect, it, vi } from 'vitest';

// A stand-in socket whose events the tests fire by hand.
const handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
const fakeSocket = {
	connected: false,
	id: 'sock-1',
	on: vi.fn((event: string, handler: (...args: unknown[]) => void) => { (handlers[event] ??= []).push(handler); }),
	off: vi.fn(),
	emit: vi.fn(),
};
const fire = (event: string, ...args: unknown[]) => handlers[event]?.forEach(handler => handler(...args));

vi.mock('socket.io-client', () => ({ default: () => fakeSocket }));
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
