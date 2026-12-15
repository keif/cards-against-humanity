import { createBrowserAnalytics } from '@fullybakedlabs/analytics/browser';
import { analyticsConfig } from './analyticsConfig';

// Anonymous Umami events. Payloads never carry names, card text or anything typed, and party
// codes are scrubbed from the page addresses Umami records (see installUrlScrubber).
type UmamiPayload = { url?: string; referrer?: string; [key: string]: unknown };

declare global {
	interface Window {
		umami?: { track: (name: string, data?: Record<string, string | number | boolean>) => void };
		umamiBeforeSend?: (type: string, payload: UmamiPayload) => UmamiPayload;
	}
}

// Paths that contain no party code. Keep in step with ROUTE_PATH in App.tsx: any other path is
// treated as a party code, so a new static page reads as /game/:partyCode until it's added here.
const STATIC_PATHS = new Set([
	'/',
	'/join',
	'/community/cards',
	'/moderator',
	'/how-to-play',
	'/game-rules',
	'/submit-cards',
	'/privacy',
	'/content-policy',
	'/moderation-guidelines',
	'/license',
	'/products',
]);

// Replaces party codes in a path: /join/:code for the lobby, /game/:partyCode for the game
// itself (served at /:partyCode).
export const cleanPath = (pathname: string): string => {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
	if (STATIC_PATHS.has(path)) return path;
	if (path.startsWith('/join/')) return '/join/:code';
	return '/game/:partyCode';
};

// Cleans a same-site URL (absolute or a path) and drops its query and hash. Other sites'
// URLs, such as an external referrer, are left alone.
export const cleanUrl = (value: string | undefined, origin: string = window.location.origin): string | undefined => {
	if (!value) return value;
	try {
		const url = new URL(value, origin);
		if (url.origin !== origin) return value;
		const path = cleanPath(url.pathname);
		return /^https?:\/\//i.test(value) ? `${url.origin}${path}` : path;
	} catch {
		return value;
	}
};

// Umami calls this (named by data-before-send on its script tag) before every page view and event.
export const installUrlScrubber = (): void => {
	window.umamiBeforeSend = (_type, payload) => ({
		...payload,
		url: cleanUrl(payload.url),
		referrer: cleanUrl(payload.referrer),
	});
};

// Custom events via the shared package: a no-op when tracking is off or the script isn't loaded,
// and never throws.
export const trackEvent = createBrowserAnalytics(analyticsConfig({
	VITE_UMAMI_HOST: import.meta.env.VITE_UMAMI_HOST,
	VITE_UMAMI_WEBSITE_ID: import.meta.env.VITE_UMAMI_WEBSITE_ID,
})).track;
