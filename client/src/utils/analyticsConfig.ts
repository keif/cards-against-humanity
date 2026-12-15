import type { AnalyticsConfig } from '@fullybakedlabs/analytics';

// One place for the Umami settings, shared by the build (vite.config.ts) and the app. The host and
// website ID are public; override them with VITE_UMAMI_HOST / VITE_UMAMI_WEBSITE_ID at build time
// (an empty website ID turns tracking off). Only the production domains are counted.
export const analyticsConfig = (env: { VITE_UMAMI_HOST?: string; VITE_UMAMI_WEBSITE_ID?: string }): AnalyticsConfig => ({
	provider: 'umami',
	host: env.VITE_UMAMI_HOST || 'https://analytics.fullybakedlabs.com',
	websiteId: env.VITE_UMAMI_WEBSITE_ID,
	domains: ['phuckingcards.com', 'www.phuckingcards.com'],
});
