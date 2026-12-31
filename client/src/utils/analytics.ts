import { analytics } from '@/analytics';

// Anonymous Umami events. Payloads never carry names, card text or anything typed, and party
// codes are scrubbed from the page addresses Umami records (see installUrlScrubber).
type EventData = Record<string, string | number | boolean>;
type UmamiPayload = { url?: string; referrer?: string; [key: string]: unknown };

declare global {
	interface Window {
		umamiBeforeSend?: (type: string, payload: UmamiPayload) => UmamiPayload;
	}
}

// Paths that contain no party code or deck id. Keep in step with ROUTE_PATH in App.tsx: any other path is
// treated as a party code, so a new static page reads as /game/:partyCode until it's added here.
const STATIC_PATHS = new Set([
	'/',
	'/join',
	'/community/cards',
	'/decks/new',
	'/moderator',
	'/how-to-play',
	'/game-rules',
	'/submit-cards',
	'/privacy',
	'/content-policy',
	'/moderation-guidelines',
	'/license',
	'/products',
	'/play',
	'/whats-new',
]);

// Replaces party codes and deck ids in a path: /join/:code for the lobby, /decks/:id for a deck,
// /eights/:code for Crazy Eights, /fish/:code for Go Fish, /game/:partyCode for the original game (served at /:partyCode).
export const cleanPath = (pathname: string): string => {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
	if (STATIC_PATHS.has(path)) return path;
	if (path.startsWith('/join/')) return '/join/:code';
	if (path.startsWith('/tv/')) return '/tv/:code';
	if (path.startsWith('/eights/')) return '/eights/:code';
	if (path.startsWith('/fish/')) return '/fish/:code';
	if (path.startsWith('/decks/')) return path.endsWith('/edit') ? '/decks/:id/edit' : '/decks/:id';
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

// The shared loader doesn't set Umami's privacy attributes, so add them to the injected script
// tag. Call right after analytics.load(): Umami reads them when the script runs, not before.
export const tagUmamiScript = (): void => {
	const el = document.querySelector('script[data-website-id]');
	if (!el) return;
	el.setAttribute('data-before-send', 'umamiBeforeSend');
	el.setAttribute('data-exclude-search', 'true');
	el.setAttribute('data-exclude-hash', 'true');
};

// Goes through the shared analytics client, so a provider swap needs no change here.
// A no-op when tracking is off (dev, blocked, no website ID); never throws.
export const trackEvent = (name: string, data?: EventData): void => {
	analytics.track(name, data);
};
