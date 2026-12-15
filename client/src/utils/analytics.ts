// Anonymous Umami events. Payloads never carry names, party codes, card text or anything typed.
type EventData = Record<string, string | number | boolean>;

declare global {
	interface Window {
		umami?: { track: (name: string, data?: EventData) => void };
	}
}

// A no-op when the script isn't loaded (dev, blocked, analytics off); never throws.
export const trackEvent = (name: string, data?: EventData): void => {
	try {
		window.umami?.track(name, data);
	} catch {
		// Analytics must never break the game.
	}
};
