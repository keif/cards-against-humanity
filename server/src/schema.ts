import crypto from 'crypto';
import partition from 'lodash/partition';
import type Redis from 'ioredis';
import CrazyEights, { type EightsState } from '@/games/crazyEights/CrazyEights';
import GoFish, { type FishState } from '@/games/goFish/GoFish';
import TurnGame, { MIN_PLAYERS } from '@/models/TurnGame';
import Game from '@/models/Game';
import type Party from '@/models/Party';
import { getDeckService } from '@/services/deckService';
import { isGameType } from '@/utils/gameConfig';
import logger from '@/utils/logger';
import { CallbackType, LobbyInterface, PlayerInterface, PlayerRoundState, PublicGameState, GameConfig, DEFAULT_GAME_CONFIG } from "@/models/types";

// Typed as Party, not Game: anything only one game has needs an instanceof check first. These run
// in async socket handlers, where a call to a missing method would take the whole server down.
// No prototype, so a code like "constructor" finds nothing rather than a built-in property.
let games: { [index: string]: Party } = Object.create(null);
// Party code -> when the idle sweep first found none of its players present. Any player action or
// state fetch for the party clears it, so play between two sweeps also counts as activity.
const emptySince = new Map<string, number>();

// Who is still here (connected, or dropped within the grace period), from the server's
// presence tracker. Every game uses it to stop waiting on players and judges who have gone.
let presentSessions: (() => Set<string>) | undefined;
export const setPresenceProvider = (provider: () => Set<string>): void => {
    presentSessions = provider;
    Object.values(games).forEach(existing => existing?.setPresenceProvider(provider));
};

// Party codes are made here, never by the client, so they can't collide with a running
// game and a mistyped code finds nothing instead of opening a new, empty party.
// No 0/o, 1/l/i: codes get read aloud across a room. 31^6 is about 887 million codes.
export const PARTY_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const PARTY_CODE_LENGTH = 6;
// A code nobody joins (an abandoned tab) is freed after this long.
export const PARTY_RESERVATION_MS = 60 * 60 * 1000;
const reservedCodes = new Map<string, number>(); // code -> expires at

export const createPartyCode = (now = Date.now(), randomInt: (max: number) => number = crypto.randomInt): string => {
    // Pruned here rather than on a timer: reservations only grow through this (rate-limited) call.
    for (const [code, expiresAt] of reservedCodes) {
        if (expiresAt <= now) reservedCodes.delete(code);
    }
    for (let attempt = 0; attempt < 10; attempt++) {
        let code = '';
        for (let i = 0; i < PARTY_CODE_LENGTH; i++) code += PARTY_CODE_ALPHABET[randomInt(PARTY_CODE_ALPHABET.length)];
        if (!games[code] && !reservedCodes.has(code)) {
            reservedCodes.set(code, now + PARTY_RESERVATION_MS);
            return code;
        }
    }
    throw new Error('Could not find a free party code');
};

// A party exists once its code was handed out (until the reservation lapses) or its game was made.
export const partyExists = (partyCode: string, now = Date.now()): boolean =>
    !!games[partyCode] || (reservedCodes.get(partyCode) ?? 0) > now;

const createGame = async (partyCode: string, roundLength: number, cb: CallbackType, gameConfig: GameConfig = DEFAULT_GAME_CONFIG): Promise<Party> => {
    console.log('🎲 Creating game with config:', {
        partyCode,
        rebootingEnabled: gameConfig.enabledRules.rebootingTheUniverse,
        fullConfig: gameConfig
    });

    if (gameConfig.game === 'crazyEights') games[partyCode] = new CrazyEights(partyCode, cb, gameConfig);
    else if (gameConfig.game === 'goFish') games[partyCode] = new GoFish(partyCode, cb, gameConfig);
    else games[partyCode] = new Game(partyCode, roundLength, cb, gameConfig);
    reservedCodes.delete(partyCode);
    if (presentSessions) games[partyCode].setPresenceProvider(presentSessions);

    // Initialize game with cards from Redis
    try {
        await games[partyCode].initialize();
    } catch (error) {
        // Nobody is seated yet: free the code for another try, e.g. without the deck that failed.
        delete games[partyCode];
        reservedCodes.set(partyCode, Date.now() + PARTY_RESERVATION_MS);
        throw error;
    }

    console.group('created game:');
    console.log('partyCode:', partyCode);
    console.log('cb:', cb);
    console.log('gameConfig:', gameConfig);
    console.log('games[partyCode].gameConfig:', games[partyCode].gameConfig);
    console.log('games[partyCode].partyCode:', games[partyCode].partyCode);
    console.log('games[partyCode].players:', games[partyCode].players);
    console.groupEnd();
    return games[partyCode];
};

const getGame = async (partyCode: string, cb?: CallbackType, gameConfig?: GameConfig): Promise<Party> => {
    const existingGame = games[partyCode];
    if (existingGame) {
        console.log('🔄 Game exists, returning existing (config preserved):', {
            partyCode,
            existingConfig: existingGame.gameConfig.enabledRules.rebootingTheUniverse,
            ignoringNewConfig: gameConfig !== undefined
        });
        return existingGame;
    } else {
        console.log('🆕 Game does not exist, creating new game');
        // if game doesn't exist, create a new one
        // Provide a default callback if none was supplied
        const defaultCallback: CallbackType = (success, message) => {
            console.log(`Game event (no callback provided): ${success} | ${message}`);
        };
        await createGame(partyCode, 60, cb || defaultCallback, gameConfig || DEFAULT_GAME_CONFIG);
    }
    return games[partyCode];
};

// A party's packs are fixed when it's created, so the way out is a new party.
export const JOIN_DECK_EMPTY_MESSAGE = 'There aren\'t enough answer cards left to deal you a hand. Start a new party with more packs to play.';

const JOIN_CUSTOM_DECK_EMPTY_MESSAGE = 'This party\'s deck doesn\'t have enough answers to seat another player.';

export const joinRefusedMessage = (partyCode: string): string => {
    if (games[partyCode] instanceof TurnGame) return 'This party is full.';
    return games[partyCode]?.gameConfig.deckOnly ? JOIN_CUSTOM_DECK_EMPTY_MESSAGE : JOIN_DECK_EMPTY_MESSAGE;
};

export const JOIN_REMOVED_MESSAGE = 'The host removed you from this party.';

// House rules come only with a party's first join (getGame ignores them after that), so a new
// player's rules are dropped once the party exists. A repeat join from someone seated isn't new.
export const joinIgnoresRules = (partyCode: string, sessionID: string): boolean =>
    games[partyCode] !== undefined && games[partyCode].players[sessionID] === undefined;

// Whether the host removed this session. Removed players can't rejoin or follow the party's updates.
export const wasRemoved = (partyCode: string, sessionID: string): boolean =>
    games[partyCode]?.wasRemoved(sessionID) === true;

// Resolves false when the player couldn't be seated (the host removed them, or the deck can't
// deal them a full hand).
export const joinGame = async (partyCode: string, sessionID: string, name: string, gameConfig?: GameConfig): Promise<boolean> => {
    console.log("joinGame", partyCode, sessionID, name, gameConfig);
    console.log('🎯 joinGame config details:', {
        hasConfig: !!gameConfig,
        rebootingEnabled: gameConfig?.enabledRules?.rebootingTheUniverse,
        fullConfig: gameConfig
    });
    let game = await getGame(partyCode, undefined, gameConfig);
    emptySince.delete(partyCode);
    return game.addNewPlayer(name, sessionID);
};

// returns the players in the game []
export const getLobbyState = async (partyCode: string, sessionID: string, cb: CallbackType, gameConfig?: GameConfig, connectedSessionIDs?: Set<string>): Promise<LobbyInterface> => {
    console.log("getLobbyState", partyCode, sessionID, cb, gameConfig);

    // Check if game exists - don't create one if it doesn't
    const existingGame = games[partyCode];
    if (!existingGame) {
        console.log('📋 No game exists yet for lobby state');
        return {
            exists: partyExists(partyCode),
            players: [],
            playerIDs: [],
            currentPlayer: null,
            started: false,
            hostName: null,
            isHost: false
        };
    }

    // Enough for their screen to say so, and nothing about who is still playing.
    if (wasRemoved(partyCode, sessionID)) {
        return { exists: true, players: [], playerIDs: [], currentPlayer: null, started: false, hostName: null, isHost: false, removed: true };
    }

    emptySince.delete(partyCode);

    // Update the round finished notifier to ensure Socket.IO events are emitted correctly
    // This is critical for timeout handling - when multiple clients connect, we need the
    // latest callback that has access to the Socket.IO server instance
    existingGame.setRoundFinishedNotifier(cb);

    const deckTitle = existingGame instanceof Game ? existingGame.deckTitle : undefined;
    const { deckID } = existingGame.gameConfig;
    const currentPlayer = existingGame.getPlayer(sessionID);
    const hostSessionID: string | null = existingGame.getHostSessionID(connectedSessionIDs);
    const seated = Object.values(existingGame.players) as PlayerInterface[];

    return {
        exists: true,
        players: seated.map(player => player.name),
        playerIDs: seated.map(player => player.pID),
        currentPlayer: currentPlayer || null,
        started: existingGame.started === true,
        game: existingGame.gameConfig.game ?? DEFAULT_GAME_CONFIG.game,
        // Same rule startGameAsHost enforces, so only the player who can start sees the button.
        hostName: hostSessionID ? existingGame.players[hostSessionID]?.name ?? null : null,
        isHost: hostSessionID !== null && hostSessionID === sessionID,
        notice: existingGame.lobbyNotice,
        deck: deckTitle === undefined || deckID === undefined ? undefined : {
            id: deckID,
            title: deckTitle,
            only: existingGame.gameConfig.deckOnly === true
        },
        cardRules: existingGame.gameConfig.cardRules
    };
};

// For a shared screen (the TV view): the lobby and, once started, the round, as anyone in the
// room may see them. Read-only: it never seats anyone or counts as activity, so a forgotten TV
// doesn't keep an abandoned party alive (see sweepIdleGames).
export const getPublicState = (partyCode: string, connectedSessionIDs?: Set<string>): PublicGameState => {
    const existingGame = games[partyCode];
    if (!existingGame) {
        return { exists: partyExists(partyCode), players: [], hostName: null, started: false, round: null };
    }
    const seated = Object.values(existingGame.players) as PlayerInterface[];
    const hostSessionID: string | null = existingGame.getHostSessionID(connectedSessionIDs);
    return {
        exists: true,
        players: seated.map(player => player.name),
        hostName: hostSessionID ? existingGame.players[hostSessionID]?.name ?? null : null,
        started: existingGame.started === true,
        game: existingGame.gameConfig.game ?? DEFAULT_GAME_CONFIG.game,
        notice: existingGame.lobbyNotice,
        deckTitle: existingGame instanceof Game ? existingGame.deckTitle : undefined,
        round: existingGame instanceof Game ? existingGame.getPublicRoundState(connectedSessionIDs) : null,
    };
};

export const getPlayerRoundState = async (partyCode: string, sessionID: string, connectedSessionIDs?: Set<string>): Promise<PlayerRoundState | null> => {
    // Check if game exists - don't create one if it doesn't
    const existingGame = games[partyCode];
    if (!existingGame) {
        return null;  // Game doesn't exist yet, player needs to join first
    }
    emptySince.delete(partyCode);
    return existingGame instanceof Game ? existingGame.getPlayerRoundState(sessionID, connectedSessionIDs) : null;
};

// In-game actions only act on a party that exists: a party removed for being idle stays gone,
// rather than coming back as an empty game with default rules the first time a stale tab acts.
const findParty = (partyCode: string, cb: CallbackType): Party | undefined => {
    const found = games[partyCode];
    if (!found) cb(false, 'Game not found');
    else emptySince.delete(partyCode);
    return found;
};

// For the prompt game's own actions. A stale tab or a made-up message can send one to a party
// playing something else.
const findGame = (partyCode: string, cb: CallbackType): Game | undefined => {
    const found = findParty(partyCode, cb);
    if (!found || found instanceof Game) return found;
    cb(false, 'That isn\'t part of this game');
    return undefined;
};

export const playCard = async (partyCode: string, cardIDs: number | number[], sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.playCard(cardIDs, sessionID, cb);
};

export const judgeSelectCard = async (partyCode: string, cardID: number, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.judgeSelectCard(sessionID, cardID, cb);
};

export const judgeRankCards = async (partyCode: string, cardIDs: unknown, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.judgeRankCards(sessionID, cardIDs, cb);
};

export const shuffleCards = async (partyCode: string, sourceIdx: number, destIdx: number, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.shuffleCard(sessionID, sourceIdx, destIdx, cb);
};

// Players only: anyone who knows the code (a removed player included) could otherwise end rounds.
export const endRound = async (partyCode: string, sessionID: string, cb: CallbackType): Promise<void> => {
    const found = findGame(partyCode, cb);
    if (!found) return;
    if (found.getPlayer(sessionID)) found.endRound(cb);
    else cb(false, 'You are not a player in this game');
};

// Returns why the removal was refused, or null once the player is out (see Game.removePlayer).
export const removePlayer = (partyCode: string, hostSessionID: string, pID: unknown, hostCandidates: Set<string>): string | null => {
    const found = games[partyCode];
    return found ? found.removePlayer(hostSessionID, pID, hostCandidates) : 'Game not found';
};

export const discardCard = async (partyCode: string, cardID: number, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.discardCard(sessionID, cardID, cb);
};

export const rebootHand = async (partyCode: string, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.rebootHand(sessionID, cb);
};

export const endGameWithHaiku = async (partyCode: string, sessionID: string, cb: CallbackType): Promise<void> => {
    findGame(partyCode, cb)?.endGameWithHaiku(sessionID, cb);
};

// The party with this code if it's playing that game, or why there isn't one.
const findPlaying = <T extends Party>(partyCode: string, type: new (...args: any[]) => T): T | string => {
    const found = games[partyCode];
    if (!found) return 'Game not found';
    if (!(found instanceof type)) return 'That isn\'t part of this game';
    emptySince.delete(partyCode);
    return found;
};

export const getEightsState = (partyCode: string, sessionID: string, connectedSessionIDs?: Set<string>): EightsState | null => {
    const found = findPlaying(partyCode, CrazyEights);
    return typeof found === 'string' ? null : found.getState(sessionID, connectedSessionIDs);
};

export const getFishState = (partyCode: string, sessionID: string, connectedSessionIDs?: Set<string>): FishState | null => {
    const found = findPlaying(partyCode, GoFish);
    return typeof found === 'string' ? null : found.getState(sessionID, connectedSessionIDs);
};

// These return why the action was refused, or null once it's done.
export const playEightsMove = (partyCode: string, sessionID: string, moveNum: unknown, move: unknown): string | null => {
    const found = findPlaying(partyCode, CrazyEights);
    return typeof found === 'string' ? found : found.move(sessionID, moveNum, move);
};

export const nextEightsRound = (partyCode: string, sessionID: string, moveNum: unknown): string | null => {
    const found = findPlaying(partyCode, CrazyEights);
    return typeof found === 'string' ? found : found.nextRound(sessionID, moveNum);
};

export const askForFish = (partyCode: string, sessionID: string, moveNum: unknown, ask: unknown): string | null => {
    const found = findPlaying(partyCode, GoFish);
    return typeof found === 'string' ? found : found.ask(sessionID, moveNum, ask);
};

export const restartGame = async (partyCode: string, sessionID: string, getConnectedSessionIDs: () => Set<string>, cb: CallbackType): Promise<void> => {
    await findParty(partyCode, cb)?.restartGame(sessionID, cb, getConnectedSessionIDs);
};

// Start from the lobby. Only the host (the earliest-seated player still in the party) may start.
// The start is recorded so getLobbyState can send a player who missed the broadcast (offline at
// the time) on to the game. Returns false, changing nothing, for anyone else, an unknown party or a
// game that needs more players.
export const startGameAsHost = (partyCode: string, sessionID: string, connectedSessionIDs: Set<string>): boolean => {
    const existingGame = games[partyCode];
    if (!existingGame || existingGame.getHostSessionID(connectedSessionIDs) !== sessionID) return false;
    const { deckID } = existingGame.gameConfig;
    // Once per party: not for a repeated press, or a return to the lobby mid-game.
    if (deckID && existingGame instanceof Game && !existingGame.started && existingGame.rounds.length === 0) {
        getDeckService()?.countPlay(deckID).catch(error =>
            logger.error('Could not count a deck play', { deckID, error: error instanceof Error ? error.message : String(error) }));
    }
    return existingGame.start();
};

// Why startGameAsHost said no. Only the turn-based games refuse their host.
export const startRefusedMessage = (partyCode: string, sessionID: string, connectedSessionIDs: Set<string>): string =>
    games[partyCode]?.getHostSessionID(connectedSessionIDs) === sessionID
        ? `${games[partyCode] instanceof GoFish ? 'Go Fish' : 'Crazy Eights'} needs at least ${MIN_PLAYERS} players`
        : 'Only the host can start the game';

// After a play or vote: stop waiting on players, voters or a judge who have gone (see
// Game.checkPresence). Without this, an untimed round with a departed player never ends.
export const checkGameForAdvancement = (partyCode: string, connectedSessionIDs: Set<string>): void => {
    games[partyCode]?.checkPresence(connectedSessionIDs);
};

export const checkAllGamesForAdvancement = async (connectedSessionIDs: Set<string>): Promise<void> => {
    // Iterate through all active games
    for (const partyCode in games) {
        const game = games[partyCode];
        if (game) {
            game.checkPresence(connectedSessionIDs);
        }
    }
};

// Games live only in memory, so a party nobody comes back to is dropped after this long with
// none of its players present. Long enough for a group to step away and still rematch.
export const IDLE_GAME_TTL_MS = 30 * 60 * 1000;
export const IDLE_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// Removes games none of whose players have been present for IDLE_GAME_TTL_MS, finished or not,
// and returns their codes. presentIn gives the sessions in that party, so a player who moved on
// to another party doesn't keep this one alive. A removed code then reads as an unknown party.
export const sweepIdleGames = (presentIn: (partyCode: string) => Set<string>, now = Date.now()): string[] => {
    const removed: string[] = [];
    for (const partyCode in games) {
        const game = games[partyCode];
        const present = presentIn(partyCode);
        if (Object.keys(game.players).some(sessionID => present.has(sessionID))) {
            emptySince.delete(partyCode);
            continue;
        }
        const since = emptySince.get(partyCode);
        if (since === undefined) {
            emptySince.set(partyCode, now);
        } else if (now - since >= IDLE_GAME_TTL_MS) {
            clearTimeout(game.roundTimer ?? undefined);
            game.roundTimer = null;
            delete games[partyCode];
            emptySince.delete(partyCode);
            removed.push(partyCode);
        }
    }
    return removed;
};

// Games live in memory, so a restart (every deploy) would end them. On shutdown each game and
// unexpired party code is written to Redis, and the next process loads them back on startup.
// A save left unclaimed (the server stayed down) lapses like an idle game would.
const SAVED_GAME_PREFIX = 'game:';
const SAVED_RESERVATION_PREFIX = 'party-reservation:';

// Stops every round timer first: the process is going, and a round moving on after its snapshot
// would be lost. Restored games get fresh timers.
export const saveGames = async (redis: Redis, now = Date.now()): Promise<number> => {
    const codes = Object.keys(games);
    codes.forEach(code => {
        clearTimeout(games[code].roundTimer ?? undefined);
        games[code].roundTimer = null;
    });
    const batch = redis.multi();
    // A game with nobody seated may still be loading its decks for the first join: save just its
    // code, so the party still exists and that join builds the game afresh on the next process.
    const [seated, empty] = partition(codes, code => Object.keys(games[code].players).length > 0);
    seated.forEach(code => batch.set(SAVED_GAME_PREFIX + code, JSON.stringify(games[code].toSnapshot()), 'PX', IDLE_GAME_TTL_MS));
    empty.forEach(code => batch.set(SAVED_RESERVATION_PREFIX + code, '1', 'PX', PARTY_RESERVATION_MS));
    reservedCodes.forEach((expiresAt, code) => {
        if (expiresAt > now) batch.set(SAVED_RESERVATION_PREFIX + code, '1', 'PXAT', expiresAt);
    });
    await batch.exec();
    return seated.length;
};

// Reads every key under prefix with its remaining lifetime, and deletes them.
const takeSaved = async (redis: Redis, prefix: string): Promise<Map<string, { value: string; ttlMs: number }>> => {
    const keys = await redis.keys(prefix + '*');
    const saved = new Map<string, { value: string; ttlMs: number }>();
    if (!keys.length) return saved;
    const batch = redis.multi();
    keys.forEach(key => batch.get(key).pttl(key));
    const replies = (await batch.exec()) ?? [];
    await redis.del(...keys);
    keys.forEach((key, i) => {
        const value = replies[2 * i]?.[1];
        if (typeof value === 'string') saved.set(key.slice(prefix.length), { value, ttlMs: Number(replies[2 * i + 1]?.[1]) });
    });
    return saved;
};

// Loads what saveGames wrote and removes it from Redis. notifierFor gives each game the callback
// that tells its party a round moved on. Returns the seated players' sessions, none of which has
// reconnected yet. A save that can't be read is logged and skipped, so one bad game can't keep
// the server from starting.
export const restoreGames = async (redis: Redis, notifierFor: (partyCode: string) => CallbackType, now = Date.now()): Promise<{ partyCodes: string[]; sessionIDs: string[] }> => {
    const partyCodes: string[] = [];
    const sessionIDs: string[] = [];
    for (const [code, { value }] of await takeSaved(redis, SAVED_GAME_PREFIX)) {
        try {
            const snapshot = JSON.parse(value);
            // A save without a game type is from before there was a choice. One this version doesn't
            // know (after a rollback, say) can't be played here, so don't mistake it for ours.
            const { game: gameType } = snapshot.gameConfig;
            if (gameType !== undefined && !isGameType(gameType)) throw new Error('Unknown game type');
            const type = gameType === 'crazyEights' ? CrazyEights : gameType === 'goFish' ? GoFish : Game;
            const restored: Party = type.fromSnapshot(snapshot, notifierFor(code));
            if (presentSessions) restored.setPresenceProvider(presentSessions);
            games[code] = restored;
            partyCodes.push(code);
            sessionIDs.push(...Object.keys(restored.players));
        } catch (error) {
            logger.error('Could not restore a saved game', { partyCode: code, error: error instanceof Error ? error.message : String(error) });
        }
    }
    for (const [code, { ttlMs }] of await takeSaved(redis, SAVED_RESERVATION_PREFIX)) {
        if (!games[code] && ttlMs > 0) reservedCodes.set(code, now + ttlMs);
    }
    return { partyCodes, sessionIDs };
};
export default { joinGame, getLobbyState, getPlayerRoundState, playCard, judgeSelectCard, judgeRankCards, shuffleCards, endRound, discardCard, rebootHand, endGameWithHaiku, restartGame };