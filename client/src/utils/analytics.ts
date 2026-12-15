import { analytics } from '@/analytics';

// Anonymous events. Payloads never carry names, party codes, card text or anything typed.
type EventData = Record<string, string | number | boolean>;

// Goes through the shared analytics client, so a provider swap needs no change here.
// A no-op when tracking is off (dev, blocked, no website ID); never throws.
export const trackEvent = (name: string, data?: EventData): void => {
	analytics.track(name, data);
};
