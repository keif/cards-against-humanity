import { spawn, type ChildProcess } from 'child_process';
import { createServer } from 'net';
import Redis from 'ioredis';
import type { TestProject } from 'vitest/node';

// The Redis-backed suites call FLUSHDB, so they must never reach a Redis that
// holds anything else. By default each run starts its own throwaway
// redis-server on a free port, with nothing saved to disk. CI points
// TEST_REDIS_PORT at the job's own Redis service instead.

declare module 'vitest' {
	export interface ProvidedContext {
		redisHost: string;
		redisPort: number;
	}
}

const HOST = '127.0.0.1';

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
	const probe = createServer();
	probe.once('error', reject);
	probe.listen(0, HOST, () => {
		const { port } = probe.address() as { port: number };
		probe.close(() => resolve(port));
	});
});

const waitForRedis = async (port: number, child: ChildProcess, spawnFailed: () => Error | undefined): Promise<void> => {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		const failure = spawnFailed();
		if (failure) throw failure;
		if (child.exitCode !== null) throw new Error(`redis-server exited with code ${child.exitCode}`);
		const client = new Redis({ host: HOST, port, lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
		client.on('error', () => {});
		try {
			await client.connect();
			await client.ping();
			return;
		} catch {
			await new Promise((r) => setTimeout(r, 100));
		} finally {
			client.disconnect();
		}
	}
	throw new Error('redis-server did not start within 10s');
};

export default async function setup(project: TestProject) {
	const configured = process.env.TEST_REDIS_PORT;
	if (configured) {
		project.provide('redisHost', process.env.TEST_REDIS_HOST || HOST);
		project.provide('redisPort', Number(configured));
		return;
	}

	const port = await freePort();
	const child = spawn('redis-server', ['--port', String(port), '--bind', HOST, '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
	let spawnError: Error | undefined;
	child.once('error', (err) => {
		spawnError = new Error(
			`Could not start redis-server for the tests (${err.message}). Install Redis (e.g. brew install redis), or set TEST_REDIS_PORT to a Redis used only for tests.`,
		);
	});
	try {
		await waitForRedis(port, child, () => spawnError);
	} catch (err) {
		child.kill();
		throw err;
	}

	project.provide('redisHost', HOST);
	project.provide('redisPort', port);

	return () => {
		child.kill();
	};
}
