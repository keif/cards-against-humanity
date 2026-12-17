import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SERVER_URL', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('is the site itself in production, even if a dev address is set', async () => {
		vi.stubEnv('PROD', true);
		vi.stubEnv('VITE_SERVER_URL', 'http://localhost:8080');

		expect((await import('./serverUrl')).SERVER_URL).toBe(window.location.origin);
	});

	it('is the configured address in development', async () => {
		vi.stubEnv('VITE_SERVER_URL', 'http://localhost:9999');

		expect((await import('./serverUrl')).SERVER_URL).toBe('http://localhost:9999');
	});

	// A page that works out its own address can send visitors to their own computer.
	it('is the only place that reads VITE_SERVER_URL', () => {
		const sources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
		const readers = Object.keys(sources).filter(
			path => !path.includes('.test.') && sources[path].includes('VITE_SERVER_URL')
		);

		expect(readers).toEqual(['./serverUrl.ts']);
	});
});
