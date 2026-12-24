import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'net';
import game, { createPartyCode } from '@/schema';
import logger from '@/utils/logger';
import { InputValidator } from '@/utils/validation';

// Runs the real server (index.ts) in this process and talks to it over real sockets. Vitest reports
// any error that escapes a handler and fails the run.
vi.mock('@/utils/logger', () => ({
	default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), http: vi.fn() },
	loggerStream: { write: vi.fn() },
}));

let port: number;

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
	const probe = createServer();
	probe.once('error', reject);
	probe.listen(0, () => {
		const { port: free } = probe.address() as { port: number };
		probe.close(() => resolve(free));
	});
});

// Just enough of the Socket.IO protocol for one client: 40 connects, 42 is an event, 2/3 are ping/pong.
const connect = async () => {
	const ws = new WebSocket(`ws://localhost:${port}/socket.io/?EIO=4&transport=websocket`);
	const received: [string, ...any[]][] = [];
	let connected = false;
	ws.onmessage = ({ data }) => {
		const packet = String(data);
		if (packet.startsWith('0')) ws.send('40');
		else if (packet === '2') ws.send('3');
		else if (packet.startsWith('40')) connected = true;
		else if (packet.startsWith('42')) received.push(JSON.parse(packet.slice(2)));
	};
	await vi.waitFor(() => expect(connected).toBe(true), 5000);
	return {
		emit: (...event: [string, ...unknown[]]) => ws.send('42' + JSON.stringify(event)),
		// The next event with this name, removed so a later call waits for a new one.
		next: (name: string): Promise<any> => vi.waitFor(() => {
			const index = received.findIndex(([event]) => event === name);
			if (index < 0) throw new Error(`No ${name} event yet`);
			return received.splice(index, 1)[0][1];
		}, 5000),
		close: () => ws.close(),
	};
};

type Client = Awaited<ReturnType<typeof connect>>;

describe('Socket handler failures', () => {
	let alice: Client;
	let other: Client;
	let partyCode: string;

	beforeAll(async () => {
		for (const method of ['log', 'group'] as const) vi.spyOn(console, method).mockImplementation(() => {});
		port = await freePort();
		process.env.PORT = String(port);
		await import('@/index');
		await vi.waitFor(() => expect(logger.info).toHaveBeenCalledWith('Server started', expect.anything()), 10_000);

		partyCode = createPartyCode();
		alice = await connect();
		alice.emit('joinParty', { partyCode, name: 'Alice' });
		await alice.next('newLobbyState');
		other = await connect();
	}, 30_000);

	afterEach(() => {
		vi.mocked(logger.error).mockClear();
	});

	afterAll(() => {
		alice?.close();
		other?.close();
	});

	const expectPartyStillWorks = async () => {
		alice.emit('getLobbyState', partyCode);
		expect(await alice.next('getLobbyState')).toMatchObject({ exists: true, players: ['Alice'], isHost: true });
	};

	it.each<[string, unknown[]]>([
		['missing', []],
		['null', [null]],
		['a string', ['hello']],
		['a number', [42]],
		['an array', [[1, 2]]],
	])('refuses a joinParty payload that is %s', async (_label, args) => {
		other.emit('joinParty', ...args);

		expect(await other.next('error')).toEqual({ message: 'Invalid join request' });
		expect(logger.error).not.toHaveBeenCalled();
		await expectPartyStillWorks();
	});

	it.each([
		'getLobbyState', 'leaveParty', 'joinParty', 'startGame', 'watchParty', 'getPlayerRoundState', 'playCard', 'discardCard',
		'rebootHand', 'endGameWithHaiku', 'removePlayer', 'restartGame', 'judgeSelectCard', 'judgeRankCards', 'shuffleCards', 'endRound',
	])('%s copes with unexpected arguments and no acknowledgement callback', async (event) => {
		const client = await connect();
		client.emit(event);
		for (const value of [null, 42, 'hello', [], {}]) {
			client.emit(event, value);
			client.emit(event, partyCode, value, value);
		}
		// Events from one client are handled in order, so this reply means the ones above have run.
		client.emit('getLobbyState', partyCode);
		await client.next('getLobbyState');
		client.close();

		expect(logger.error).not.toHaveBeenCalled();
		await expectPartyStillWorks();
	});

	it.each<[string, string, () => void]>([
		['rejects', 'getLobbyState', () => { vi.spyOn(game, 'getLobbyState').mockRejectedValueOnce(new TypeError('Alice secret')); }],
		['throws', 'startGame', () => { vi.spyOn(InputValidator, 'validatePartyCode').mockImplementationOnce(() => { throw new TypeError('Alice secret'); }); }],
	])('survives a handler that %s, and logs it without the message', async (_label, event, fail) => {
		fail();
		other.emit(event, partyCode);

		expect(await other.next('error')).toEqual({ message: 'Something went wrong. Please try again.' });
		expect(logger.error).toHaveBeenCalledExactlyOnceWith('Socket handler failed', {
			event,
			socketId: expect.any(String),
			error: 'TypeError',
			stack: expect.stringContaining('at '),
		});
		const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
		expect(logged).not.toContain('Alice');
		expect(logged).not.toContain(partyCode);
		await expectPartyStillWorks();
	});
});
