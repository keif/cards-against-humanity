import type { AnalyticsConfig } from '@fullybakedlabs/analytics';
import { createBrowserAnalytics } from '@fullybakedlabs/analytics/browser';

const DEFAULT_SRC = 'https://analytics.fullybakedlabs.com/script.js';

// Pure so tests can feed it env values. An empty/missing website ID disables tracking.
export function buildConfig(env: { id?: string; src?: string; prod: boolean }): AnalyticsConfig {
	const { origin, pathname } = new URL(env.src?.trim() || DEFAULT_SRC);
	return {
		provider: 'umami',
		host: origin,
		scriptName: pathname.replace(/^\/+/, ''),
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
