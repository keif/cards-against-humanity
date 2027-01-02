import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, request, Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { createOriginCheck } from './originCheck';

const ALLOWED = 'https://phuckingcards.com';
const ATTACKER = 'https://evil.example';

describe('Socket.IO origin check', () => {
	let httpServer: HttpServer;
	let io: Server;
	let port: number;

	beforeAll(async () => {
		httpServer = createServer();
		io = new Server(httpServer, { allowRequest: createOriginCheck([ALLOWED]) });
		await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', resolve));
		port = (httpServer.address() as AddressInfo).port;
	});

	afterAll(async () => {
		await new Promise<void>(resolve => io.close(() => resolve()));
	});

	// Opens a polling handshake and resolves with the HTTP status.
	const pollingStatus = (headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
		const req = request({ host: '127.0.0.1', port, path: '/socket.io/?EIO=4&transport=polling', headers }, res => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on('error', reject);
		req.end();
	});

	// Opens a websocket handshake (what an attacker's page would send) and resolves
	// with 101 if the server upgraded, otherwise the refusal status.
	const websocketStatus = (headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
		const req = request({
			host: '127.0.0.1',
			port,
			path: '/socket.io/?EIO=4&transport=websocket',
			headers: {
				Connection: 'Upgrade',
				Upgrade: 'websocket',
				'Sec-WebSocket-Version': '13',
				'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
				...headers,
			},
		});
		req.on('upgrade', (_res, socket) => {
			socket.destroy();
			resolve(101);
		});
		req.on('response', res => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on('error', reject);
		req.end();
	});

	describe('websocket handshake', () => {
		it('refuses an origin that is not allowed', async () => {
			expect(await websocketStatus({ Origin: ATTACKER })).not.toBe(101);
		});

		it('upgrades an allowed origin', async () => {
			expect(await websocketStatus({ Origin: ALLOWED })).toBe(101);
		});

		it('upgrades a request with no Origin (non-browser client)', async () => {
			expect(await websocketStatus({})).toBe(101);
		});

		it('refuses an origin that only differs by scheme, port, or trailing slash', async () => {
			for (const origin of ['http://phuckingcards.com', 'https://phuckingcards.com:8443', `${ALLOWED}/`, 'https://phuckingcards.com.evil.example']) {
				expect(await websocketStatus({ Origin: origin })).not.toBe(101);
			}
		});

		it('refuses the literal "null" origin sent by sandboxed frames', async () => {
			expect(await websocketStatus({ Origin: 'null' })).not.toBe(101);
		});
	});

	describe('polling handshake', () => {
		it('refuses an origin that is not allowed with 403', async () => {
			expect(await pollingStatus({ Origin: ATTACKER })).toBe(403);
		});

		it('accepts an allowed origin', async () => {
			expect(await pollingStatus({ Origin: ALLOWED })).toBe(200);
		});

		it('accepts a same-origin GET, which browsers send without Origin', async () => {
			expect(await pollingStatus({})).toBe(200);
		});
	});
});
