import type { IncomingMessage } from 'http';

type AllowRequest = (req: IncomingMessage, callback: (err: string | null | undefined, success: boolean) => void) => void;

// Socket.IO's `cors` option only adds response headers to polling requests; a
// websocket handshake skips CORS entirely, so another site could open a socket
// that carries a visitor's session cookie. This runs on every Engine.IO
// handshake (polling and websocket upgrade) and refuses foreign origins.
//
// A request with no Origin header is let through: browsers always send Origin
// on a websocket handshake and on cross-origin requests, so a missing Origin
// means a same-origin polling GET or a non-browser client, neither of which
// can ride a victim's cookies.
export const createOriginCheck = (allowedOrigins: readonly string[]): AllowRequest => (req, callback) => {
	const origin = req.headers.origin;
	if (origin === undefined || allowedOrigins.includes(origin)) {
		callback(null, true);
		return;
	}
	callback('Origin not allowed', false);
};
