import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'net';
import { DEFAULT_GAME_CONFIG } from '@/models/types';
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
		'getEightsState', 'eightsMove', 'eightsNextRound', 'getFishState', 'fishAsk',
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

	it('plays Crazy Eights over real sockets, telling the party about each move', async () => {
		const code = createPartyCode();
		const [host, guest] = [await connect(), await connect()];
		host.emit('joinParty', { partyCode: code, name: 'Hana', gameConfig: { ...DEFAULT_GAME_CONFIG, game: 'crazyEights' } });
		await host.next('newLobbyState');
		// Alone, the host stays in the lobby and hears why.
		host.emit('startGame', code);
		expect(await host.next('error')).toEqual({ message: 'Crazy Eights needs at least 2 players' });
		guest.emit('joinParty', { partyCode: code, name: 'Gus' });
		await guest.next('newLobbyState');
		guest.emit('startGame', code);
		expect(await guest.next('error')).toEqual({ message: 'Only the host can start the game' });
		host.emit('startGame', code);
		await guest.next('gameStarted');

		const look = async (client: Client) => {
			client.emit('getEightsState', code.toUpperCase());
			return client.next('getEightsState');
		};
		const { moveNum } = await look(host);
		host.emit('eightsMove', code, moveNum, { type: 'draw' });
		await guest.next('newGameState');
		await host.next('newGameState');
		expect((await look(guest)).players[0]).toMatchObject({ name: 'Hana', cardCount: 8 });

		// A double tap: no error, only a nudge to refetch, and nothing drawn.
		host.emit('eightsMove', code, moveNum, { type: 'draw' });
		await host.next('newGameState');
		expect((await look(host)).hand).toHaveLength(8);

		guest.emit('eightsMove', code, moveNum + 1, { type: 'draw' });
		expect(await guest.next('error')).toEqual({ message: 'It isn\'t your turn' });
		guest.emit('eightsNextRound', code, 1);
		await guest.next('newGameState');
		other.emit('getEightsState', code);
		expect(await other.next('getEightsState')).toBeNull();
		host.close();
		guest.close();
	});

	it('plays Go Fish over real sockets, telling the party about each ask', async () => {
		const code = createPartyCode();
		const [host, guest] = [await connect(), await connect()];
		host.emit('joinParty', { partyCode: code, name: 'Hana', gameConfig: { ...DEFAULT_GAME_CONFIG, game: 'goFish' } });
		await host.next('newLobbyState');
		host.emit('startGame', code);
		expect(await host.next('error')).toEqual({ message: 'Go Fish needs at least 2 players' });
		guest.emit('joinParty', { partyCode: code, name: 'Gus' });
		await guest.next('newLobbyState');
		host.emit('startGame', code);
		await guest.next('gameStarted');

		const look = async (client: Client) => {
			client.emit('getFishState', code.toUpperCase());
			return client.next('getFishState');
		};
		const { moveNum, hand } = await look(host);
		const ask = { target: 1, rank: hand[0][1] };
		guest.emit('fishAsk', code, moveNum, ask);
		expect(await guest.next('error')).toEqual({ message: 'It isn\'t your turn' });
		host.emit('fishAsk', code, moveNum, { ...ask, target: 0 });
		expect(await host.next('error')).toEqual({ message: 'Choose another player to ask' });
		host.emit('fishAsk', code, moveNum, ask);
		await guest.next('newGameState');
		await host.next('newGameState');
		expect((await look(guest)).log).toMatchObject([{ asker: 0, ...ask }]);

		// A double tap: no error, only a nudge to refetch, and no second ask.
		host.emit('fishAsk', code, moveNum, ask);
		await host.next('newGameState');
		expect((await look(host)).log).toHaveLength(1);

		// A late player is dealt in, so everyone's screen has to refetch.
		const late = await connect();
		late.emit('joinParty', { partyCode: code, name: 'Lou' });
		await guest.next('newGameState');
		expect((await look(guest)).players).toHaveLength(3);
		late.close();

		other.emit('getFishState', code);
		expect(await other.next('getFishState')).toBeNull();
		host.close();
		guest.close();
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
