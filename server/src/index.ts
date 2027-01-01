// Only use module-alias in production (dev uses tsconfig-paths)
if (process.env.NODE_ENV === 'production') {
	require('module-alias/register');
}
import dotenv from 'dotenv';
import cookieParser from 'cookie-parser';
import cookieSession from 'cookie-session';
import crypto from 'crypto';
import express, { Express } from 'express';
import session from 'express-session';
import RedisStore from 'connect-redis';
import { createServer } from 'http';
import * as os from 'os';
import * as path from 'path';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { GameConfig, PlayerRoundState } from '@/models/types';
import game, { askForFish, checkAllGamesForAdvancement, checkGameForAdvancement, createPartyCode, getEightsState, getFishState, getPublicState, IDLE_SWEEP_INTERVAL_MS, JOIN_REMOVED_MESSAGE, joinIgnoresRules, joinRefusedMessage, nextEightsRound, partyExists, playEightsMove, removePlayer, restoreGames, saveGames, setPresenceProvider, startGameAsHost, startRefusedMessage, sweepIdleGames, wasRemoved } from '@/schema';
import { STALE_MOVE } from '@/models/TurnGame';
import { InputValidator } from '@/utils/validation';
import logger, { loggerStream } from '@/utils/logger';
import { createPresence } from '@/utils/presence';
import morgan from 'morgan';
import { API_PATHS, checkSocketRateLimit, getSocketClientIP, mountHttpRateLimiter } from '@/middleware/rateLimiter';
import { createOriginCheck } from '@/middleware/originCheck';
import { CardService } from '@/services/cardService';
import { initializeCardService } from '@/models/Card';
import { DeckService, initializeDeckService } from '@/services/deckService';
import { DeckUnavailableError } from '@/models/Game';
import { VoteService } from '@/services/voteService';
import { initializeVoteService } from '@/models/Vote';
import cards from '@/data/cards';
import { createCardRouter } from '@/routes/cardRoutes';
import { createDeckRouter, deckBodyParser } from '@/routes/deckRoutes';
import { createPartyRouter } from '@/routes/partyRoutes';

// Load environment variables from .env file
dotenv.config({ path: path.join(__dirname, '../../.env') });

const SESSION_NAME = 'cah_cookie_session';
// Secure session secret generation
const generateSessionSecret = (): string => {
	if (process.env.SESSION_SECRET) {
		return process.env.SESSION_SECRET;
	}

	console.warn('⚠️  WARNING: SESSION_SECRET not set in environment. Using auto-generated secret.');
	console.warn('   This will invalidate all sessions on server restart!');
	console.warn('   Set SESSION_SECRET environment variable for production.');

	return crypto.randomBytes(64).toString('hex');
};

const SESSION_SECRET = generateSessionSecret();
const COOKIE_MAX_AGE = 6 * 60 * 60 * 1000 // 6 hours
const app: Express = express();
const server = createServer(app);
// Configure CORS for Socket.IO
const getAllowedOrigins = (): string[] => {
	if (process.env.ALLOWED_ORIGINS) {
		return process.env.ALLOWED_ORIGINS.split(',').map(origin => origin.trim());
	}

	// Development defaults
	if (process.env.NODE_ENV !== 'production') {
		return [
			'http://localhost:3000',
			'http://localhost:5173', // Vite dev server
			'http://127.0.0.1:3000',
			'http://127.0.0.1:5173'
		];
	}

	// Production - must be explicitly set
	console.error('❌ ALLOWED_ORIGINS environment variable must be set in production');
	process.exit(1);
};

// Initialize Socket.IO server
const io: Server = new Server(server, {
	cors: {
		origin: getAllowedOrigins(),
		methods: ['GET', 'POST'],
		credentials: true
	},
	transports: ['polling', 'websocket'], // The client starts on websocket and falls back to polling
	// cors above does not apply to websocket handshakes; this refuses other sites' origins on both transports.
	allowRequest: createOriginCheck(getAllowedOrigins()),
	// Additional security options
	allowEIO3: false, // Force latest Engine.IO version
	pingTimeout: 60000,
	pingInterval: 25000
});

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = Number(process.env.REDIS_PORT || 6379);

// Redis clients for Socket.IO adapter
const pubClient = new Redis({ host: redisHost, port: redisPort });
const subClient = pubClient.duplicate();

// Redis client for session store
const redisClient = new Redis({ host: redisHost, port: redisPort });

// Set up Socket.IO Redis adapter
io.adapter(createAdapter(pubClient, subClient));
logger.info('Socket.IO Redis adapter configured');

redisClient.on('connect', () => {
  logger.info('Redis session store connected');
});

redisClient.on('error', (err) => {
  logger.error('Redis session store error', { error: err.message });
});

// Initialize CardService and seed cards
const cardService = new CardService(redisClient);
initializeCardService(cardService);

const deckService = new DeckService(redisClient);
initializeDeckService(deckService);

// Initialize VoteService
const voteService = new VoteService(redisClient);
initializeVoteService(voteService);

// Seed cards on startup (only runs once)
cardService.seedOfficialCards(cards).catch((err) => {
	logger.error('Failed to seed cards', { error: err.message });
	process.exit(1);
});

// Middleware to parse JSON bodies
app.use(morgan('combined', { stream: loggerStream }));

// Production runs behind exactly one nginx reverse proxy (docker-compose.prod.yml,
// nginx/conf.d), which appends the client address to X-Forwarded-For. Trusting
// one hop makes req.ip the real client instead of nginx, so each visitor gets
// their own rate-limit bucket. Outside production there is no proxy, and
// trusting the header would let clients spoof their IP past the limiter.
// The Socket.IO limiter below uses the same hop count.
const TRUSTED_PROXY_HOPS = process.env.NODE_ENV === 'production' ? 1 : 0;
app.set('trust proxy', TRUSTED_PROXY_HOPS);

// Apply HTTP rate limiting to API routes only (static assets are not counted)
mountHttpRateLimiter(app);

// Socket.IO rate limiting middleware
io.use((socket, next) => {
	const clientIP = getSocketClientIP(socket.handshake, TRUSTED_PROXY_HOPS);

	if (!checkSocketRateLimit(clientIP)) {
		return next(new Error('Rate limit exceeded'));
	}

	next();
});

// Create Redis session store
const redisStore = new RedisStore({
	client: redisClient,
	prefix: 'cah:sess:',
	ttl: COOKIE_MAX_AGE / 1000 // TTL in seconds
});

// Create session middleware with proper configuration
const sessionMiddleware = session({
	store: redisStore,
	cookie: {
		httpOnly: true,
		maxAge: COOKIE_MAX_AGE,
		// Production serves the client and server from one origin (nginx proxy), so the
		// cookie never needs to go cross-site. Lax keeps it off other sites' requests.
		sameSite: 'lax',
		secure: process.env.NODE_ENV === 'production'
	},
	name: SESSION_NAME,
	resave: false,
	rolling: true, // Refresh session on each request
	saveUninitialized: true, // Create session even if nothing stored
	secret: SESSION_SECRET,
	genid: () => crypto.randomUUID(), // Generate unique session IDs
});

// CORS middleware for regular HTTP endpoints
app.use((req, res, next) => {
	const origin = req.headers.origin;
	const allowedOrigins = getAllowedOrigins();

	if (origin && allowedOrigins.includes(origin)) {
		res.setHeader('Access-Control-Allow-Origin', origin);
		res.setHeader('Access-Control-Allow-Credentials', 'true');
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
		res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
	}

	if (req.method === 'OPTIONS') {
		return res.sendStatus(200);
	}

	next();
});

// After CORS, so other allowed origins can read a parser's error.
app.use('/api/decks', deckBodyParser);
app.use(express.json());
app.use(cookieParser());

// Sessions only on API paths: static assets and the SPA fallback must not
// create Redis sessions (they are not rate limited). The client establishes
// its session via GET /session before opening the socket.
app.use(API_PATHS, sessionMiddleware);

// API routes - Create router with Socket.IO instance for real-time updates
app.use('/api/cards', createCardRouter(io));
// New parties get their code here (rate limited with the rest of /api).
app.use('/api/party', createPartyRouter(createPartyCode));
app.use('/api/decks', createDeckRouter(deckService));

// Serve production build
app.use(express.static(path.join(__dirname, '../../client', 'dist')));

// Convert Express session middleware to Socket.IO middleware
const wrap = (middleware: any) => (socket: any, next: any) => middleware(socket.request, {}, next);
io.use(wrap(sessionMiddleware));

// Socket.IO session middleware - ensure session exists and initialize it
io.use((socket, next) => {
	const req = socket.request as any;
	const session = req.session;

	logger.info('Socket handshake attempt', {
		socketId: socket.id,
		hasCookies: !!req.headers.cookie,
		hasSession: !!session,
		sessionID: session?.id,
		initialized: session?.initialized
	});

	if (session) {
		// Initialize the session by storing a flag
		// This ensures the session is saved and the cookie is set properly
		if (!session.initialized) {
			session.initialized = true;
			session.save((err: any) => {
				if (err) {
					logger.error('Failed to save session', { error: err.message });
					return next(err);
				}
				logger.info('Socket session established and initialized', {
					socketId: socket.id,
					sessionID: session.id
				});
				next();
			});
		} else {
			logger.info('Socket session established (existing)', {
				socketId: socket.id,
				sessionID: session.id
			});
			next();
		}
	} else {
		next(new Error('Session not found'));
	}
});

// Helper function to get persistent sessionID from socket
const getSessionID = (socket: any): string => {
	const session = socket.request.session;
	return session.id; // Use the session.id directly
};

// Which sessions are connected, and which dropped within the grace period. A round waits for a
// player whose connection blipped; once the grace period ends without them, check again.
const presence = createPresence({
	onGraceExpired: (sessionID) => {
		logger.info('Disconnect grace period ended', { sessionID });
		// Runs from a timer, so nothing upstream would catch a failure: log it rather than let
		// an unhandled rejection take the process (and every party) down.
		checkAllGamesForAdvancement(presence.present()).catch(error => {
			logger.error('Round check after grace period failed', {
				sessionID,
				error: error instanceof Error ? error.message : String(error)
			});
		});
	},
});
// Every game asks this who is still here, so it stops waiting on players and judges who have gone.
setPresenceProvider(() => presence.present());

// Sessions with a socket in this party's room. Hosting and the rematch roster go by who is in
// the party, not who has any tab open on the site. Games live in this process's memory, so the
// local room is the whole party; reading it directly avoids a Redis round trip per state fetch.
const partySessionIDs = (partyCode: string): Set<string> => {
	const socketIDs = io.sockets.adapter.rooms.get(partyCode) ?? new Set<string>();
	return new Set([...socketIDs].map(id => presence.sessionFor(id)).filter((id): id is string => !!id));
};

// Tells a party its round moved on (a timer ran out, or the game skipped ahead), so they refetch.
const roundNotifier = (partyCode: string) => (success: boolean, message: string) => {
	console.log(`Round ended, going to judge-selecting ${success} | ${message}`);
	io.to(partyCode).emit('newGameState');
};

// Drop parties nobody has come back to, so finished and abandoned games don't pile up in memory.
// Presence is by party room: a tab still open elsewhere on the site doesn't keep an old party.
setInterval(() => {
	const removed = sweepIdleGames(partySessionIDs);
	if (removed.length) logger.info('Removed idle games', { count: removed.length, partyCodes: removed });
}, IDLE_SWEEP_INTERVAL_MS).unref();

app.get('/session', (req, res) => {
	logger.info('Session endpoint accessed', {
		sessionID: req.session.id,
		hasCookie: !!req.headers.cookie
	});
	res.json({
		sessionID: req.session.id,
		name: req.session.name || null
	});
});

io.on('connection', (socket) => {
	const sessionID = getSessionID(socket);

	// Track this socket's session
	presence.connect(socket.id, sessionID);

	logger.info('User connected', {
  		socketId: socket.id,
		sessionID,
  		host: os.hostname(),
  		userAgent: socket.request.headers['user-agent'],
  		ip: socket.handshake.address
  	});

	// Register every handler with this, not socket.on: it is the one place a failure in any handler,
	// sync or async, is caught and logged.
	const on = (event: string, handler: (...args: any[]) => unknown) => {
		socket.on(event, async (...args: any[]) => {
			try {
				await handler(...args);
			} catch (error) {
				// Error messages can contain player input, so log only the error's type and where it happened.
				logger.error('Socket handler failed', {
					event,
					socketId: socket.id,
					error: error instanceof Error ? error.name : typeof error,
					stack: error instanceof Error ? error.stack?.split('\n').filter(line => /^\s+at /.test(line)).join('\n') : undefined
				});
				socket.emit('error', { message: 'Something went wrong. Please try again.' });
			}
		});
	};

	// Let the rest of the party refetch, so the game-over screen and the lobby can hand hosting to someone still here.
	// Every handler must look games and rooms up by the same (lowercase) code: see validatePartyCode.
	const normalizePartyCode = (raw: unknown): string | null => {
		const validation = InputValidator.validatePartyCode(raw);
		return validation.isValid ? validation.sanitizedValue! : null;
	};

	// A tab that watched as a TV (see watchParty) and then went back to the lobby or game.
	// If it was already in this party's room, the party refetches, since who is host may change.
	const countAsPlayer = (partyCode: string) => {
		if (presence.sessionFor(socket.id)) return;
		presence.connect(socket.id, sessionID);
		if (socket.rooms.has(partyCode)) {
			socket.to(partyCode).emit('newLobbyState');
			socket.to(partyCode).emit('newGameState');
		}
	};

	on('disconnecting', () => {
		for (const room of socket.rooms) {
			if (room !== socket.id) socket.to(room).emit('newGameState');
			// The lobby may need to hand the Start button to the next player.
			if (room !== socket.id) socket.to(room).emit('newLobbyState');
		}
	});

	// Clean up on disconnect
	on('disconnect', async () => {
		// Rounds don't move on without this player yet: if it was their last connection they get
		// the grace period, and presence checks again when it ends (see onGraceExpired).
		presence.disconnect(socket.id);
		logger.info('User disconnected', { socketId: socket.id, sessionID });
	});

	// StartGameScreen
	on('getLobbyState', async (rawPartyCode) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		countAsPlayer(partyCode);
		console.group(`${sessionID} | getLobbyState`);
		console.log("partyCode:", partyCode);
		console.groupEnd();
		// A socket arriving in the room (first visit or after a reconnect) can change who is host,
		// so the rest of the lobby refetches once. Fetches from sockets already here don't broadcast.
		const arriving = !socket.rooms.has(partyCode) && !wasRemoved(partyCode, sessionID);
		if (arriving) {
			socket.join(partyCode);
			socket.to(partyCode).emit('newLobbyState');
		}

		let response = await game.getLobbyState(partyCode, sessionID, roundNotifier(partyCode), undefined, partySessionIDs(partyCode));
		console.log('response:', response);
		socket.emit('getLobbyState', response);
	});

	// The lobby screen closed (the player went elsewhere in the app, or on to the game, whose
	// screen rejoins the room when it asks for round state). Leave the room so this tab no longer
	// counts as present: otherwise an absent host would keep everyone else from starting.
	on('leaveParty', (partyCode) => {
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);
		if (!partyCodeValidation.isValid) return;
		const code = partyCodeValidation.sanitizedValue!;
		if (!socket.rooms.has(code)) return;
		socket.leave(code);
		// Lobby and game screens both refetch: who is host (and can start or rematch) may have changed.
		socket.to(code).emit('newLobbyState');
		socket.to(code).emit('newGameState');
	});

	on('joinParty', async (payload: unknown) => {
		if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
			socket.emit('error', { message: 'Invalid join request' });
			return;
		}
		const { partyCode, name, gameConfig } = payload as { partyCode?: unknown; name?: unknown; gameConfig?: GameConfig };
		console.group(`${sessionID} | joinParty`);
		console.log('sessionID:', sessionID);
		console.log('partyCode:', partyCode);
		console.log('name:', name);
		console.log('gameConfig:', gameConfig);
		console.groupEnd();

		// Validate and sanitize inputs
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);
		if (!partyCodeValidation.isValid) {
			socket.emit('error', { message: `Invalid party code: ${partyCodeValidation.error}` });
			return;
		}

		const nameValidation = InputValidator.validatePlayerName(name);
		if (!nameValidation.isValid) {
			socket.emit('error', { message: `Invalid name: ${nameValidation.error}` });
			return;
		}

		const sanitizedPartyCode = partyCodeValidation.sanitizedValue!;
		const sanitizedName = nameValidation.sanitizedValue!;

		// Only codes the server handed out: a typo must not open a new, empty party.
		if (!partyExists(sanitizedPartyCode)) {
			socket.emit('error', { message: 'No party with that code' });
			// The lobby refetches on this and shows its not-found state (e.g. a reservation that lapsed).
			socket.emit('newLobbyState');
			return;
		}

		try {
			// Someone else joined first, so their house rules stand and these are dropped.
			const rulesIgnored = gameConfig != null && joinIgnoresRules(sanitizedPartyCode, sessionID);
			const seated = await game.joinGame(sanitizedPartyCode, sessionID, sanitizedName, gameConfig);
			if (wasRemoved(sanitizedPartyCode, sessionID)) {
				socket.emit('error', { message: JOIN_REMOVED_MESSAGE });
				return;
			}
			socket.join(sanitizedPartyCode);
			if (!seated) {
				socket.emit('error', { message: joinRefusedMessage(sanitizedPartyCode) });
				return;
			}
			if (rulesIgnored) socket.emit('houseRulesIgnored');
			io.to(sanitizedPartyCode).emit('newLobbyState');
			io.to(sanitizedPartyCode).emit('newGameState'); // some games deal a late player in at once
		} catch (error) {
			socket.emit('error', { message: error instanceof DeckUnavailableError ? error.message : 'Failed to join party' });
		}
	});

	on('startGame', (partyCode) => {
		console.log(`${sessionID} | startGame`);
		console.log('partyCode:', partyCode);

		// Validate party code
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);
		if (!partyCodeValidation.isValid) {
			socket.emit('error', { message: `Invalid party code: ${partyCodeValidation.error}` });
			return;
		}

		const sanitizedPartyCode = partyCodeValidation.sanitizedValue!;

		// Only the host can start; the start is remembered for players who were offline for it.
		if (!startGameAsHost(sanitizedPartyCode, sessionID, partySessionIDs(sanitizedPartyCode))) {
			const message = startRefusedMessage(sanitizedPartyCode, sessionID, partySessionIDs(sanitizedPartyCode));
			logger.warn('Start refused', { partyCode: sanitizedPartyCode, sessionID, message });
			socket.emit('error', { message });
			return;
		}
		// Notify all clients in the party to navigate to game view
		logger.info('Game started', { partyCode: sanitizedPartyCode, startedBy: sessionID });
		io.to(sanitizedPartyCode).emit('gameStarted', { partyCode: sanitizedPartyCode });
	});

	// TvScreen: a shared screen follows the party without a seat. It joins the room for the
	// broadcasts (newLobbyState, gameStarted, newGameState) and refetches on each. Being in the room
	// makes it neither host nor a player anyone waits on: those go by seated players only.
	on('watchParty', (rawPartyCode) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) {
			socket.emit('watchParty', { exists: false, players: [], hostName: null, started: false, round: null });
			return;
		}
		// A TV opened in a player's browser shares their session: stop this socket counting as that
		// player being here, so rounds, hosting and the idle sweep go by their game tab alone. If it
		// was counted in this party already (the tab went from the lobby to the TV view), the party
		// refetches, since who is host may have changed.
		const leftAsPlayer = !!presence.sessionFor(socket.id) && socket.rooms.has(partyCode);
		presence.disconnect(socket.id);
		// Removed players don't follow the party's updates (see wasRemoved), on a TV either.
		const state = wasRemoved(partyCode, sessionID)
			? { exists: false, players: [], hostName: null, started: false, round: null }
			: getPublicState(partyCode, partySessionIDs(partyCode));
		if (state.exists) socket.join(partyCode);
		if (leftAsPlayer) {
			socket.to(partyCode).emit('newLobbyState');
			socket.to(partyCode).emit('newGameState');
		}
		socket.emit('watchParty', state);
	});

	// PlayerSelectionScreen

	on('getPlayerRoundState', async (rawPartyCode) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		countAsPlayer(partyCode);
		console.log(`${sessionID} | getPlayerRoundState`)
		if (!wasRemoved(partyCode, sessionID)) socket.join(partyCode);
		let gameState: PlayerRoundState | null = await game.getPlayerRoundState(partyCode, sessionID, partySessionIDs(partyCode));
		socket.emit('getPlayerRoundState', gameState);
	});

	on('playCard', async (partyCode, cardIDs) => {
		console.log(`${sessionID} | playCard | cards:`, cardIDs);
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);

		// Normalize to array for validation
		const cardIDArray = Array.isArray(cardIDs) ? cardIDs : [cardIDs];

		// Validate all card IDs
		const invalidCard = cardIDArray.find(id => !InputValidator.validateCardId(id).isValid);
		if (!partyCodeValidation.isValid || invalidCard !== undefined) {
			socket.emit('error', { message: 'Invalid input parameters' });
			return;
		}

		// Convert validated IDs to numbers
		const validatedCardIDs = cardIDArray.map(id => parseInt(String(id)));

		await game.playCard(
			partyCodeValidation.sanitizedValue!,
			validatedCardIDs.length === 1 ? validatedCardIDs[0] : validatedCardIDs,
			sessionID,
			(success, message) => {
				if (success) {
					io.to(partyCodeValidation.sanitizedValue!).emit('newGameState');
					checkGameForAdvancement(partyCodeValidation.sanitizedValue!, presence.present());
				} else {
					socket.emit('error', { message });
				}
			}
		);
	});

	on('discardCard', async (partyCode, cardID) => {
		console.log(`${sessionID} | discardCard | card: ${cardID}`);
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);
		const cardIDValidation = InputValidator.validateCardId(cardID);

		if (!partyCodeValidation.isValid || !cardIDValidation.isValid) {
			socket.emit('error', { message: 'Invalid input parameters' });
			return;
		}

		await game.discardCard(
			partyCodeValidation.sanitizedValue!,
			parseInt(String(cardID)),
			sessionID,
			(success, message) => {
				if (success) {
					// Parse the message JSON to get player name and card text
					try {
						const discardInfo = JSON.parse(message);
						// Broadcast discard notification to all players
						io.to(partyCodeValidation.sanitizedValue!).emit('cardDiscarded', {
							playerName: discardInfo.playerName,
							cardText: discardInfo.cardText
						});
					} catch (e) {
						console.error('Failed to parse discard message:', e);
					}
					io.to(partyCodeValidation.sanitizedValue!).emit('newGameState');
				} else {
					socket.emit('error', { message });
				}
			}
		);
	});

	on('rebootHand', async (partyCode) => {
		console.log(`${sessionID} | rebootHand`);
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);

		if (!partyCodeValidation.isValid) {
			socket.emit('error', { message: 'Invalid party code' });
			return;
		}

		await game.rebootHand(
			partyCodeValidation.sanitizedValue!,
			sessionID,
			(success, message) => {
				if (success) {
					io.to(partyCodeValidation.sanitizedValue!).emit('newGameState');
				} else {
					socket.emit('error', { message });
				}
			}
		);
	});

	on('endGameWithHaiku', async (partyCode) => {
		console.log(`${sessionID} | endGameWithHaiku`);
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);

		if (!partyCodeValidation.isValid) {
			socket.emit('error', { message: 'Invalid party code' });
			return;
		}

		await game.endGameWithHaiku(
			partyCodeValidation.sanitizedValue!,
			sessionID,
			(success, message) => {
				if (success) {
					io.to(partyCodeValidation.sanitizedValue!).emit('newGameState');
					io.to(partyCodeValidation.sanitizedValue!).emit('gameEnding', { message });
				} else {
					socket.emit('error', { message });
				}
			}
		);
	});

	// `refused` is the client's acknowledgement callback, as for restartGame below.
	on('removePlayer', (rawPartyCode, pID, refused?: (message: string) => void) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		// A host whose connection just blipped is still the host here: hosting passes on at once for
		// starting a game, but the stand-in can't remove anyone until the grace period is over.
		const hostCandidates = new Set([...partySessionIDs(partyCode), ...presence.dropped()]);
		const refusal = removePlayer(partyCode, sessionID, pID, hostCandidates);
		if (refusal) {
			if (typeof refused === 'function') refused(refusal);
			else socket.emit('error', { message: refusal });
			return;
		}
		// Everyone refetches, the removed player included: their reply is what tells them.
		io.to(partyCode).emit('newGameState');
		io.to(partyCode).emit('newLobbyState');
		// By each socket's own session, not presence: a TV tab (see watchParty) isn't in presence.
		for (const socketID of [...(io.sockets.adapter.rooms.get(partyCode) ?? [])]) {
			const member = io.sockets.sockets.get(socketID);
			if (member && wasRemoved(partyCode, getSessionID(member))) member.leave(partyCode);
		}
	});

	// `refused` is the client's acknowledgement callback: it gets the reason when no rematch starts.
	on('restartGame', async (partyCode, refused?: (message: string) => void) => {
		const reply = (message: string) => typeof refused === 'function' ? refused(message) : socket.emit('error', { message });
		const partyCodeValidation = InputValidator.validatePartyCode(partyCode);
		if (!partyCodeValidation.isValid) {
			reply('Invalid party code');
			return;
		}
		const code = partyCodeValidation.sanitizedValue!;
		await game.restartGame(code, sessionID, () => partySessionIDs(code), (success, message) => {
			if (success) {
				io.to(code).emit('newGameState');
				// Players who joined from the lobby after the last game ended are dealt in too; move them to the game.
				io.to(code).emit('gameStarted', { partyCode: code });
			} else {
				reply(message);
			}
		});
	});

	on('judgeSelectCard', async (rawPartyCode, cardID) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		console.log(`${sessionID} | judgeSelectCard`);
		await game.judgeSelectCard(partyCode, cardID, sessionID, (success, message) => {
			console.log(`judgeSelectCard | ${success} | ${message} | ${sessionID}`);
			if (success) {
				io.to(partyCode).emit('newGameState');
			}
		});
	});

	on('judgeRankCards', async (rawPartyCode, cardIDs) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		await game.judgeRankCards(partyCode, cardIDs, sessionID, (success, message) => {
			if (success) io.to(partyCode).emit('newGameState');
			else socket.emit('error', { message });
		});
	});

	on('shuffleCards', async (rawPartyCode, sourceIdx, destIdx) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		await game.shuffleCards(partyCode, sourceIdx, destIdx, sessionID, (success, message) => {
			console.log(`shuffleCards | ${sessionID} | ${success} | ${message}`);
			if (success) {
				socket.emit('newGameState');
			}
		});
	});

	on('endRound', async rawPartyCode => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		await game.endRound(partyCode, sessionID, (success, message) => {
			console.log(`endRound | ${success} | ${message} | ${sessionID}`);
			if (success) {
				io.to(partyCode).emit('newGameState');
			}
		});
	});

	// The turn-based games

	const onGetState = (event: string, getState: typeof getEightsState | typeof getFishState) => on(event, (rawPartyCode) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (!partyCode) return;
		countAsPlayer(partyCode);
		if (!wasRemoved(partyCode, sessionID)) socket.join(partyCode);
		socket.emit(event, getState(partyCode, sessionID, partySessionIDs(partyCode)));
	});
	onGetState('getEightsState', getEightsState);
	onGetState('getFishState', getFishState);

	const answerMove = (partyCode: string, refusal: string | null) => {
		if (!refusal) io.to(partyCode).emit('newGameState');
		else if (refusal === STALE_MOVE) socket.emit('newGameState'); // only this screen is behind
		else socket.emit('error', { message: refusal });
	};

	// moveNum is the one in the state the player was looking at, so a double tap counts once.
	on('eightsMove', (rawPartyCode, moveNum, move) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (partyCode) answerMove(partyCode, playEightsMove(partyCode, sessionID, moveNum, move));
	});

	on('eightsNextRound', (rawPartyCode, moveNum) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (partyCode) answerMove(partyCode, nextEightsRound(partyCode, sessionID, moveNum));
	});

	on('fishAsk', (rawPartyCode, moveNum, ask) => {
		const partyCode = normalizePartyCode(rawPartyCode);
		if (partyCode) answerMove(partyCode, askForFish(partyCode, sessionID, moveNum, ask));
	});
});

// Decks are unlisted: keep their pages out of search results.
app.use('/decks', (_req, res, next) => {
	res.setHeader('X-Robots-Tag', 'noindex');
	next();
});

// serve routing to build
app.get('*', (req, res) => {
	res.sendFile(path.join(__dirname, '../../client', 'dist', 'index.html'));
});

// Deploys stop this process with SIGTERM: save every game so the next process carries on with
// them (see saveGames). As PID 1 in the container, Node would otherwise ignore the signal until
// Docker force-kills it.
let shuttingDown = false;
const shutdown = async (signal: string) => {
	if (shuttingDown) return;
	shuttingDown = true;
	// No more moves once the snapshot is taken: drop every client (they reconnect to the next
	// process) and refuse new connections.
	io.close();
	try {
		const count = await saveGames(redisClient);
		logger.info('Saved games for restart', { signal, count });
	} catch (error) {
		logger.error('Could not save games on shutdown', { signal, error: error instanceof Error ? error.message : String(error) });
	}
	process.exit(0);
};
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });

// open server, once games saved by the last process are back, so nobody finds their party missing
const PORT = process.env.PORT || 8080;
restoreGames(redisClient, roundNotifier)
	.then(({ partyCodes, sessionIDs }) => {
		presence.awaitReturn(sessionIDs);
		// Logged even at zero: the outgoing container's save log goes with it, so this is the only record of a restart.
		logger.info('Restored saved games', { count: partyCodes.length, partyCodes });
	})
	.catch(error => logger.error('Could not restore saved games', { error: error instanceof Error ? error.message : String(error) }))
	.finally(() => {
		server.listen(PORT, () => {
			logger.info('Server started', {
				port: PORT,
				environment: process.env.NODE_ENV || 'development',
				host: os.hostname()
			});
		});
	});
