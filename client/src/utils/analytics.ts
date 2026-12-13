// Umami analytics (self-hosted), loaded beside GoatCounter (see index.html).
// Off unless this is a production build and both VITE_UMAMI_HOST and VITE_UMAMI_WEBSITE_ID are
// set: then no script is added and no requests are made. Events never carry player names, card
// text, party codes or anything typed; party codes are also stripped from page URLs below.

type EventData = Record<string, string | number | boolean>;
type UmamiPayload = { url?: string; referrer?: string; [key: string]: unknown };

declare global {
	interface Window {
		umami?: { track: (name: string, data?: EventData) => void };
		umamiBeforeSend?: (type: string, payload: UmamiPayload) => UmamiPayload;
	}
}

const UMAMI_HOST = (import.meta.env.VITE_UMAMI_HOST ?? '').replace(/\/+$/, '');
const UMAMI_WEBSITE_ID = import.meta.env.VITE_UMAMI_WEBSITE_ID ?? '';
// Tracker file name on the Umami host; optional, defaults to crumbs.js.
const UMAMI_SCRIPT_NAME = import.meta.env.VITE_UMAMI_SCRIPT_NAME?.trim() || 'crumbs.js';
// Only production hosts count, so dev and staging never do.
const PRODUCTION_DOMAINS = 'phuckingcards.com,www.phuckingcards.com';

export const analyticsEnabled = import.meta.env.PROD && UMAMI_HOST !== '' && UMAMI_WEBSITE_ID !== '';

// Paths with no party code in them. Keep in step with ROUTE_PATH in App.tsx: any other path is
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

// Rewrites party codes in a path to placeholders: /join/:code for the lobby, /game/:partyCode for
// the game itself (served at /:partyCode).
export const cleanPath = (pathname: string): string => {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
	if (STATIC_PATHS.has(path)) return path;
	if (path.startsWith('/join/')) return '/join/:code';
	return '/game/:partyCode';
};

// Cleans a same-site URL (absolute, or a path) and drops its query and hash. Other sites'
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

// Adds the Umami script once. Called from index.tsx.
export const loadAnalytics = (): void => {
	if (!analyticsEnabled || document.getElementById('umami-script')) return;
	window.umamiBeforeSend = (_type, payload) => ({
		...payload,
		url: cleanUrl(payload.url),
		referrer: cleanUrl(payload.referrer),
	});
	const script = document.createElement('script');
	script.id = 'umami-script';
	script.defer = true;
	script.src = `${UMAMI_HOST}/${UMAMI_SCRIPT_NAME}`;
	script.dataset.websiteId = UMAMI_WEBSITE_ID;
	script.dataset.domains = PRODUCTION_DOMAINS;
	script.dataset.excludeSearch = 'true';
	script.dataset.excludeHash = 'true';
	script.dataset.doNotTrack = 'true';
	script.dataset.beforeSend = 'umamiBeforeSend';
	document.head.appendChild(script);
};

// Sends a custom event. A no-op when analytics is off or the script hasn't loaded.
export const trackEvent = (name: string, data?: EventData): void => {
	if (!analyticsEnabled) return;
	try {
		window.umami?.track(name, data);
	} catch {
		// Analytics must never break the game.
	}
};

// Buckets a count so no single value points at one party: 1, 2-5, 6-20, 21+.
export const countBucket = (n: number): string => {
	if (n <= 1) return '1';
	if (n <= 5) return '2-5';
	if (n <= 20) return '6-20';
	return '21+';
};
