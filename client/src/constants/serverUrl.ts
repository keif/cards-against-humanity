// In production, use same origin (nginx proxies to backend)
// In development, use VITE_SERVER_URL or localhost
export const SERVER_URL = import.meta.env.PROD
	? window.location.origin
	: (import.meta.env.VITE_SERVER_URL ?? 'http://localhost:8080');
