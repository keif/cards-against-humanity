import type { AnalyticsConfig } from '@fullybakedlabs/analytics';
import { createBrowserAnalytics } from '@fullybakedlabs/analytics/browser';

const DEFAULT_SRC = 'https://analytics.fullybakedlabs.com/script.js';

// Never throws: this runs at module init, so a bad VITE_UMAMI_SRC must not stop React from rendering.
// Relative or malformed values fall back to the default script.
function parseSrc(src?: string): URL {
	try {
		return new URL(src?.trim() || DEFAULT_SRC);
	} catch {
		return new URL(DEFAULT_SRC);
	}
}

// Pure so tests can feed it env values. An empty/missing website ID disables tracking.
export function buildConfig(env: { id?: string; src?: string; prod: boolean }): AnalyticsConfig {
	const { origin, pathname, search } = parseSrc(env.src);
	return {
		provider: 'umami',
		host: origin,
		// Keep the query string: custom trackers may be served as `tracker.js?version=2`.
		scriptName: pathname.replace(/^\/+/, '') + search,
		websiteId: env.id,
		enabled: env.prod,
	};
}

// Vite only inlines literal `import.meta.env.VITE_*` reads, so they live here and nowhere else.
export const analytics = createBrowserAnalytics(
	buildConfig({
		id: import.meta.env.VITE_UMAMI_WEBSITE_ID,
		src: import.meta.env.VITE_UMAMI_SRC,
		prod: import.meta.env.PROD,
	}),
);
