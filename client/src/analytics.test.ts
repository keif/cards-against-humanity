import { describe, expect, it } from 'vitest';
import { scriptTag } from '@fullybakedlabs/analytics';
import { buildConfig } from './analytics';

const tag = (env: Parameters<typeof buildConfig>[0]) => scriptTag(buildConfig(env));

describe('buildConfig', () => {
	it('defaults the script to the production Umami host', () => {
		expect(tag({ id: 'site-1', prod: true })).toEqual({
			src: 'https://analytics.fullybakedlabs.com/script.js',
			attrs: { defer: true, 'data-website-id': 'site-1' },
		});
	});

	it('honours a custom script URL', () => {
		expect(tag({ id: 'site-1', src: 'https://umami.example.com/tracker.js', prod: true })?.src)
			.toBe('https://umami.example.com/tracker.js');
	});

	it('falls back to the default when the script URL is empty', () => {
		expect(tag({ id: 'site-1', src: '', prod: true })?.src).toBe('https://analytics.fullybakedlabs.com/script.js');
	});

	it('keeps the query string on a custom script URL', () => {
		expect(tag({ id: 'site-1', src: 'https://umami.example.com/tracker.js?version=2', prod: true })?.src)
			.toBe('https://umami.example.com/tracker.js?version=2');
	});

	it.each(['/script.js', 'not a url', 'script.js'])('does not throw on an invalid script URL %j', src => {
		expect(() => buildConfig({ id: 'site-1', src, prod: false })).not.toThrow();
		expect(tag({ id: 'site-1', src, prod: true })?.src).toBe('https://analytics.fullybakedlabs.com/script.js');
	});

	it.each([undefined, '', '  '])('is disabled when the website ID is %j', id => {
		expect(tag({ id, prod: true })).toBeNull();
	});

	it('is disabled outside production builds', () => {
		expect(tag({ id: 'site-1', prod: false })).toBeNull();
	});
});
