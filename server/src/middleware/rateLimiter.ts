import rateLimit from 'express-rate-limit';
import type { Express, RequestHandler } from 'express';
import type { IncomingHttpHeaders } from 'http';
import logger from '@/utils/logger';

// Rate limiter for Socket.IO connections
export const socketRateLimiter = new Map<string, { count: number; resetTime: number }>();

// Entries are keyed per client IP, so drop expired windows or the map grows
// with every visitor. unref() keeps the timer from holding the process open.
export const pruneSocketRateLimiter = (now = Date.now()): void => {
	for (const [ip, limit] of socketRateLimiter) {
		if (now > limit.resetTime) {
			socketRateLimiter.delete(ip);
		}
	}
};
setInterval(pruneSocketRateLimiter, 60000).unref();

/**
 * Client IP for a Socket.IO handshake, matching what Express's req.ip returns
 * when `trust proxy` is a hop count. The handshake is a raw http request, so
 * Express's proxy handling never runs on it. Each trusted proxy appends its
 * peer address to X-Forwarded-For, so we walk back from the socket address one
 * entry per trusted hop. With 0 hops the header is ignored (no spoofing).
 */
export const getSocketClientIP = (
	handshake: { address: string; headers: IncomingHttpHeaders },
	trustedProxyHops: number
): string => {
	const forwarded = String(handshake.headers['x-forwarded-for'] ?? '')
		.split(',')
		.map((ip) => ip.trim())
		.filter(Boolean)
		.reverse();
	const chain = [handshake.address, ...forwarded];
	return chain[Math.min(trustedProxyHops, chain.length - 1)];
};

export const checkSocketRateLimit = (clientIP: string): boolean => {
    const now = Date.now();
    const windowMs = 60000; // 1 minute
    const maxRequests = 100; // Max 100 events per minute per IP

    if (!socketRateLimiter.has(clientIP)) {
        socketRateLimiter.set(clientIP, { count: 1, resetTime: now + windowMs });
        return true;
    }

    const limit = socketRateLimiter.get(clientIP)!;

    // Reset if window expired
    if (now > limit.resetTime) {
        limit.count = 1;
        limit.resetTime = now + windowMs;
        return true;
    }

    // Check if over limit
    if (limit.count >= maxRequests) {
        logger.warn('Socket rate limit exceeded', { clientIP, count: limit.count });
        return false;
    }

    limit.count++;
    return true;
};

// Express paths that serve the API. The general HTTP limiter and the session
// middleware are mounted on these only. Static assets (JS chunks, CSS, fonts)
// and the SPA fallback are deliberately left out: a single page load pulls in
// dozens of files, and a party on shared wifi shares one IP, so counting them
// locked players out. Keeping sessions off those paths too means unthrottled
// requests can't create Redis sessions. Socket.IO traffic is handled by the
// http server before Express and has its own limiter above.
export const API_PATHS = ['/api', '/session'];

// HTTP rate limiter - general API protection
// DISABLED in test environment (NODE_ENV=test) unless skipInTest is false
export const createHttpRateLimiter = ({ max = 100, skipInTest = true } = {}) => rateLimit({
	windowMs: 15 * 60 * 1000, // 15 minutes
	max, // Limit each IP to `max` requests per windowMs
	message: { error: 'Too many requests, please try again later' },
	standardHeaders: true,
	legacyHeaders: false,
	skip: () => skipInTest && process.env.NODE_ENV === 'test',
	handler: (req, res) => {
		logger.warn('HTTP rate limit exceeded', {
			ip: req.ip,
			userAgent: req.get('User-Agent')
		});
		res.status(429).json({ error: 'Too many requests, please try again later' });
	}
});

export const httpRateLimiter = createHttpRateLimiter();

// Mount the general limiter on API paths only (see API_PATHS)
export const mountHttpRateLimiter = (app: Express, limiter: RequestHandler = httpRateLimiter): void => {
	app.use(API_PATHS, limiter);
};

/**
 * Strict rate limiter for admin promotion endpoint
 * Prevents brute force attacks on ADMIN_KEY
 *
 * Configuration:
 * - 5 attempts per 15 minutes per IP address
 * - Only counts failed attempts (skipSuccessfulRequests: true)
 * - 15-minute lockout after hitting the limit
 * - Enhanced security logging
 * - DISABLED in test environment (NODE_ENV=test)
 */
export const promotionRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Limit each IP to 5 failed requests per windowMs
    message: {
        error: 'Too many promotion attempts. Please try again later.',
        retryAfter: '15 minutes'
    },
    standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
    legacyHeaders: false, // Disable `X-RateLimit-*` headers

    // Only count failed attempts (when status >= 400)
    skipSuccessfulRequests: true,

    // Skip rate limiting in test environment
    skip: (req) => {
        return process.env.NODE_ENV === 'test';
    },

    // Use default key generator (IP address with IPv6 support)
    // Removing custom keyGenerator to use express-rate-limit's built-in IPv6-safe implementation

    // Handler when rate limit is exceeded
    handler: (req, res) => {
        const ip = req.ip || 'unknown';
        const sessionId = req.session?.id || 'no-session';

        logger.warn('Rate limit exceeded for promotion endpoint', {
            ip,
            sessionId,
            endpoint: '/auth/promote',
            limitType: 'promotion_attempts',
            message: 'Too many failed promotion attempts - possible brute force attack'
        });

        res.status(429).json({
            error: 'Too many promotion attempts. Please try again later.',
            retryAfter: '15 minutes'
        });
    }
});

/**
 * Rate limiter for card submissions
 * Prevents spam and abuse of the card submission system
 *
 * Configuration:
 * - 10 submissions per hour per session
 * - Prevents rapid-fire card submission spam
 * - Session-based tracking (not just IP)
 * - DISABLED in test environment (NODE_ENV=test)
 */
export const submissionRateLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 10, // Limit each session to 10 submissions per hour
    message: {
        error: 'Too many card submissions. Please try again later.',
        retryAfter: '1 hour',
        limit: 10
    },
    standardHeaders: true,
    legacyHeaders: false,

    // Use session ID as key (more accurate than IP for logged-in users)
    // Note: We use session ID instead of IP to avoid IPv6 complexity
    // Sessions are more reliable for tracking user-specific rate limits anyway
    keyGenerator: (req) => {
        const sessionId = req.session?.id;
        // Always use session ID if available
        // If no session, use a generic key (general rate limiter will catch IP-based abuse)
        return sessionId || 'no-session';
    },

    // Handler when rate limit is exceeded
    handler: (req, res) => {
        const sessionId = req.session?.id || 'no-session';
        const ip = req.ip || 'unknown';

        logger.warn('Card submission rate limit exceeded', {
            sessionId,
            ip,
            endpoint: req.path,
            limitType: 'card_submissions',
            message: 'Too many card submissions - possible spam'
        });

        res.status(429).json({
            error: 'Too many card submissions. Please try again later.',
            retryAfter: '1 hour',
            limit: 10
        });
    },

    // Skip rate limiting for trusted moderators/admins and in test environment
    skip: (req) => {
        // Skip in test environment
        if (process.env.NODE_ENV === 'test') {
            return true;
        }

        // Skip for moderators/admins
        const role = req.session?.role;
        return role === 'moderator' || role === 'admin';
    }
});

/**
 * Rate limiter for voting on cards
 * Prevents rapid-fire voting spam and vote manipulation
 *
 * Configuration:
 * - 30 votes per minute per session
 * - Allows normal voting behavior while preventing abuse
 * - Session-based tracking
 * - DISABLED in test environment (NODE_ENV=test)
 */
export const votingRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 30, // 30 votes per minute (0.5 votes/second average)
    message: {
        error: 'Too many votes. Please slow down.',
        retryAfter: '1 minute',
        limit: 30
    },
    standardHeaders: true,
    legacyHeaders: false,

    // Use session ID as key (similar to submissionRateLimiter)
    // Note: We use session ID instead of IP to avoid IPv6 complexity
    // Sessions are more reliable for tracking user-specific rate limits anyway
    keyGenerator: (req) => {
        const sessionId = req.session?.id;
        // Always use session ID if available
        // If no session, use a generic key (general rate limiter will catch IP-based abuse)
        return sessionId || 'no-session';
    },

    // Handler when rate limit is exceeded
    handler: (req, res) => {
        const sessionId = req.session?.id || 'no-session';
        const ip = req.ip || 'unknown';

        logger.warn('Voting rate limit exceeded', {
            sessionId,
            ip,
            endpoint: req.path,
            limitType: 'voting',
            message: 'Too many votes - possible vote manipulation'
        });

        res.status(429).json({
            error: 'Too many votes. Please slow down.',
            retryAfter: '1 minute',
            limit: 30
        });
    },

    // Skip rate limiting in test environment
    skip: (req) => {
        return process.env.NODE_ENV === 'test';
    }
});

/**
 * Rate limiter for creating and reporting decks: 10 an hour per IP, since sessions are free to
 * make. Refused requests don't count, so fixing mistakes in a deck never locks its maker out.
 * DISABLED in test environment (NODE_ENV=test) unless skipInTest is false
 */
export const createDeckRateLimiter = (kind: 'creation' | 'report', { skipInTest = true } = {}) => rateLimit({
	windowMs: 60 * 60 * 1000, // 1 hour
	max: 10,
	standardHeaders: true,
	legacyHeaders: false,
	skipFailedRequests: true,
	skip: () => skipInTest && process.env.NODE_ENV === 'test',
	handler: (req, res) => {
		logger.warn('Deck rate limit exceeded', { ip: req.ip, limitType: `deck_${kind}` });
		res.status(429).json({
			error: kind === 'creation'
				? 'Too many new decks. Try again in an hour.'
				: 'Too many reports. Try again in an hour.'
		});
	}
});
