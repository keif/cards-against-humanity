// Server-side Umami events (game_ended), sent to the same self-hosted instance as the client.
// Off unless NODE_ENV is production and both UMAMI_HOST and UMAMI_WEBSITE_ID are set. Events
// never carry party codes, player names or card text: only small bucketed counts and labels.

type EventData = Record<string, string | number | boolean>;

// Umami drops requests without a real User-Agent.
const USER_AGENT = 'PhuckingCards/1.0 (Server)';
// The site's production host, as the client reports it.
const HOSTNAME = 'phuckingcards.com';
const TIMEOUT_MS = 3000;

const config = () => ({
	host: (process.env.UMAMI_HOST ?? '').replace(/\/+$/, ''),
	websiteID: process.env.UMAMI_WEBSITE_ID ?? '',
});

export const analyticsEnabled = (): boolean => {
	const { host, websiteID } = config();
	return process.env.NODE_ENV === 'production' && host !== '' && websiteID !== '';
};

// Fire-and-forget POST to Umami's /api/send. Never throws and never blocks the game: a slow or
// failing request is cut off after a few seconds and dropped.
export const sendEvent = (name: string, data: EventData, url = '/game/:partyCode'): void => {
	if (!analyticsEnabled()) return;
	const { host, websiteID } = config();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	fetch(`${host}/api/send`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
		body: JSON.stringify({
			type: 'event',
			payload: { website: websiteID, hostname: HOSTNAME, url, name, data },
		}),
		signal: controller.signal,
	})
		.catch(() => undefined)
		.finally(() => clearTimeout(timer));
};

// Buckets a count so no single value points at one party: 1, 2-5, 6-20, 21+.
export const countBucket = (n: number): string => {
	if (n <= 1) return '1';
	if (n <= 5) return '2-5';
	if (n <= 20) return '6-20';
	return '21+';
};

// Rounds get finer buckets so "games that stick" (three or more rounds) can be read off directly.
export const roundsBucket = (n: number): string => {
	if (n <= 0) return '0';
	if (n <= 2) return String(n);
	if (n <= 5) return '3-5';
	if (n <= 10) return '6-10';
	return '11+';
};
