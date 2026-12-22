import find from 'lodash/find';
import partition from 'lodash/partition';
import pickBy from 'lodash/pickBy';
import remove from 'lodash/remove';
import shuffle from 'lodash/shuffle';
import { ELIMINATION_VOTING, HAIKU_CARD_ID, JUDGE, JUDGE_SELECTING, JUDGE_WAITING, PLAYER, PLAYER_SELECTING, PLAYER_WAITING, VIEWING_WINNER } from '@/constants';
import { Card } from '@/data/types';
import { getShuffledACard, getShuffledQCard } from '@/models/Card';
import { CallbackType, GameInterface, PlayerInterface, PlayerRoundState, PublicRoundState, RoundInterface, GameConfig, DEFAULT_GAME_CONFIG } from '@/models/types';
import { DealtDeck, getDeckService } from '@/services/deckService';
import { MAX_PROMPT_BLANKS } from '@/utils/deckInput';
import logger from '@/utils/logger';
import { normalizeGameConfig } from '@/utils/gameConfig';

// Serious Business: points for 1st, 2nd and 3rd place.
export const RANKED_POINTS = [3, 2, 1];

// Smallest deck that can be played on its own: a few prompts, and answers for the fewest players.
const MIN_DECK_PROMPTS = 5;
const MIN_PLAYERS = 3;

// The party's player-made deck can't be dealt. The message is written for players.
export class DeckUnavailableError extends Error {}

class Game implements GameInterface {
	ACardDeck: Card[];
	active: boolean;
	started = false; // set when the host presses Start in the lobby (see startGameAsHost)
	// Who is still here: connected, or dropped within the grace period. Set by schema from the
	// server's presence tracker; without it (tests, scripts) nobody counts as gone.
	private presentSessions?: () => Set<string>;
	// Shown with the next round, e.g. why the last one was skipped.
	private nextRoundNotice?: string;
	// Seat numbers (pIDs) are never reused within a game: played cards point at their owner by pID.
	private nextPID = 0;
	// Sessions the host removed. They can't rejoin for as long as the party exists.
	private removedSessions = new Set<string>();
	// A removal left too few players to go on: no rounds until the host starts again from the lobby.
	private waitingForPlayers = false;
	lobbyNotice?: string; // shown in the lobby, e.g. who was removed
	deckTitle?: string; // the player-made deck in play, as it was titled when dealt
	partyCode: string;
	gameConfig: GameConfig;
	gameNum: number; // 1 for the first game, +1 for each rematch
	gameStartDate: Date;
	players: { [index: string]: any };
	QCardDeck: Card[];
	roundFinishedNotifier: CallbackType;
	roundLength: number | null; // seconds per round; null = no timer
	rounds: RoundInterface[];
	roundsIdle: number; // if at least |this.players.length.length| roundsIdle, then game state is inactive
	roundTimer: null | ReturnType<typeof setTimeout>;

	constructor(
		partyCode: string,
		roundLength: number = 10,
		roundFinishedNotifier?: CallbackType,
		gameConfig: GameConfig = DEFAULT_GAME_CONFIG
	) {
		console.group('Game constructor');
		console.log('partyCode:', partyCode);
		console.log('roundLength:', roundLength);
		console.log('roundFinishedNotifier:', roundFinishedNotifier);
		console.log('gameConfig:', gameConfig);
		console.groupEnd();
		this.active = true;
		this.roundsIdle = 0; // if at least |this.players.length.length| roundsIdle, then game state is inactive
		this.partyCode = partyCode;
		this.gameConfig = normalizeGameConfig(gameConfig, partyCode);
		this.gameStartDate = new Date();
		this.gameNum = 1;
		// Initialize decks as empty - will be populated in initialize()
		this.QCardDeck = [];
		this.ACardDeck = [];
		this.players = {};
		this.rounds = [];
		// The party's timer if it set one (null = no timer), otherwise the server default.
		this.roundLength = this.gameConfig.roundTimer === undefined ? roundLength : this.gameConfig.roundTimer;
		// Ensure roundFinishedNotifier is always a function
		this.roundFinishedNotifier = roundFinishedNotifier || ((success, message) => {
			console.warn(`Game ${partyCode}: roundFinishedNotifier not provided - ${success} | ${message}`);
		});
		this.roundTimer = null;

		this.addNewPlayer = this.addNewPlayer.bind(this);
		this.endRound = this.endRound.bind(this);
		this.getLatestRound = this.getLatestRound.bind(this);
		this.getPlayer = this.getPlayer.bind(this);
		this.getPlayerRoundState = this.getPlayerRoundState.bind(this);
		this.playCard = this.playCard.bind(this);
		this.setRoundFinishedNotifier = this.setRoundFinishedNotifier.bind(this);
	}

	/**
	 * Update the round finished notifier callback
	 * This is needed when Socket.IO clients reconnect or when the callback context changes
	 */
	setRoundFinishedNotifier(cb: CallbackType): void {
		this.roundFinishedNotifier = cb;
	}

	/**
	 * Initialize the game with cards from Redis
	 * Must be called after constructor to load cards
	 */
	async initialize(): Promise<void> {
		Object.assign(this, await this.loadDecks());
	}

	// Fetch freshly shuffled decks from the party's packs and player-made deck without touching
	// the game's own, so a caller can decide whether to use them. Throws DeckUnavailableError
	// rather than dealing without a deck the party asked for.
	private async loadDecks(): Promise<{ QCardDeck: Card[]; ACardDeck: Card[]; deckTitle?: string }> {
		const packs = this.gameConfig.packs ?? ['Base'];
		logger.info('Initializing game cards', { partyCode: this.partyCode, packs });

		// Testing mode: only multi-answer prompts. Otherwise every prompt, Pick 2 and Pick 3 included.
		const testMultiAnswerOnly = process.env.TEST_MULTI_ANSWER_ONLY === 'true';
		const numAnswersFilter = testMultiAnswerOnly ? 0 : undefined;

		if (testMultiAnswerOnly) {
			logger.warn('TEST MODE: Filtering deck to multi-answer questions only', {
				partyCode: this.partyCode,
				packs
			});
		}

		const deck = await this.loadCustomDeck();
		const [QCards, ACards] = await Promise.all([
			Promise.all(packs.map(pack => getShuffledQCard(pack, numAnswersFilter))),
			Promise.all(packs.map(pack => getShuffledACard(pack))),
		]);
		const QCardDeck = shuffle([...QCards.flat(), ...(deck?.prompts ?? [])]);
		const ACardDeck = shuffle([...ACards.flat(), ...(deck?.answers ?? [])]);

		logger.info('Game cards initialized', {
			partyCode: this.partyCode,
			packs,
			deckID: this.gameConfig.deckID,
			qCards: QCardDeck.length,
			aCards: ACardDeck.length,
			testMode: testMultiAnswerOnly
		});
		return { QCardDeck, ACardDeck, deckTitle: deck?.title };
	}

	private async loadCustomDeck(): Promise<DealtDeck | undefined> {
		const { deckID, deckOnly, handSize } = this.gameConfig;
		if (!deckID) return undefined;

		let deck: DealtDeck | null;
		try {
			const decks = getDeckService();
			if (!decks) throw new Error('DeckService not initialized');
			deck = await decks.loadForGame(deckID);
		} catch (error) {
			logger.error('Could not load a deck', { partyCode: this.partyCode, deckID, error: error instanceof Error ? error.message : String(error) });
			throw new DeckUnavailableError('Couldn\'t load the deck. Try again.');
		}
		if (!deck) throw new DeckUnavailableError('That deck is no longer available. It may have expired or been removed.');

		const minAnswers = this.answersNeededFor(MIN_PLAYERS);
		if (deckOnly && (deck.prompts.length < MIN_DECK_PROMPTS || deck.answers.length < minAnswers)) {
			throw new DeckUnavailableError(`That deck is too small to play on its own with ${handSize}-card hands. It needs ${MIN_DECK_PROMPTS} prompts and ${minAnswers} answers, and has ${deck.prompts.length} and ${deck.answers.length}.`);
		}
		return deck;
	}

	// Hands refill only when their player plays, so a deck with nothing to spare leaves hands too
	// short for a Pick 3 and the game stuck. The packs are far too big for that; a player-made
	// deck on its own keeps enough back for everyone to play the biggest prompt.
	private answersNeededFor(players: number): number {
		return players * (this.gameConfig.handSize + MAX_PROMPT_BLANKS);
	}

	// Whether a player-made deck played on its own has enough answers for one more player.
	private canSeatAnother(): boolean {
		if (!this.gameConfig.deckOnly) return true;
		const round = this.rounds[this.rounds.length - 1];
		const onTable = round?.active ? round.otherPlayerCards?.length ?? 0 : 0; // back in the deck after the round
		const seated = Object.values(this.players);
		const inHands = seated.reduce((total, player) => total + player.cards.length, 0);
		return this.ACardDeck.length + onTable + inHands >= this.answersNeededFor(seated.length + 1);
	}

	// Returns whether the player is seated, so the caller can tell them when there's no hand to deal.
	addNewPlayer(name: string, sessionID: string): boolean {
		console.group(`addNewPlayer: name: ${name} | sessionID: ${sessionID}`);
		const handSize = this.gameConfig.handSize;
		if (name == undefined || sessionID == undefined) {
			console.log(`trying to add ${name} to ${this.partyCode}`);
		} else if (this.wasRemoved(sessionID)) {
			console.log(`Cannot add ${name}: the host removed them from ${this.partyCode}`);
		} else if (this.players[sessionID]) {
			// A repeat join (e.g. a double-clicked Join) keeps their seat, number and hand.
			console.log(`${name} is already seated in ${this.partyCode}`);
		} else if (this.ACardDeck.length < handSize || !this.canSeatAnother()) {
			console.log(`Cannot add new ${name} to deck, ACardDeck has ran out of cards!`);
		} else {
			console.log(`adding ${name} to ${this.partyCode} with hand size: ${handSize}`);
			this.players[sessionID] = {
				name,
				pID: this.nextPID++,
				score: 0,
				cards: this.ACardDeck.splice(0, handSize),
				roundState: 'lobby'
			};
			this.lobbyNotice = undefined;
		}
		console.groupEnd();
		return !!this.players[sessionID];
	}

	// return the player in the game, if exists, else return null
	getPlayer(sessionID: string): PlayerInterface | null {
		console.group(`getPlayer: sessionID: ${sessionID}`);
		console.log(this.players[sessionID] ? 'VALID player returned' : 'INVALID player - null return')
		console.groupEnd();
		return this.players[sessionID] ? this.players[sessionID] : null;
	}

	// get the latest active round or create a new empty round (if it's the first round)
	getLatestRound(): RoundInterface | null {
		const playerSize = Object.keys(this.players).length;
		const current = this.rounds[this.rounds.length - 1];
		if (this.waitingForPlayers || (playerSize < 3 && !current?.active)) {
			console.log('Cannot getLatestRound. not enough players to start a game');
			return null;
		} else if (this.rounds.length === 0 || (!this.rounds.slice(-1)[0].active && !this.getGameWinners())) {
			console.log('creating new round, since old round was not active (or this is the first round)');

			this.ACardDeck = shuffle(this.ACardDeck);

			const qCard = (this.QCardDeck.splice(0, 1))[0];

			// God is Dead / Survival of the Fittest: No judge, all players participate
			const roundJudge = (this.gameConfig.enabledRules.godIsDead || this.gameConfig.enabledRules.survivalOfTheFittest)
				? null
				: find(this.players, player => player.pID === this.nextJudgePID());

			// Dealt after picking the judge so judge-less modes give every player the extra card.
			this.dealPackingHeat(qCard, roundJudge?.pID);

			let round: RoundInterface = {
				active: true,
				otherPlayerCards: [],
				QCard: qCard,
				roundEndTime: undefined,
				roundJudge,
				roundNum: this.rounds.length + 1,
				roundState: 'players-selecting',
				roundStartTime: new Date(),
				votes: this.gameConfig.enabledRules.godIsDead ? {} : undefined,
				eliminationVotes: this.gameConfig.enabledRules.survivalOfTheFittest ? {} : undefined,
				eliminatedCards: this.gameConfig.enabledRules.survivalOfTheFittest ? [] : undefined,
				eliminationRound: this.gameConfig.enabledRules.survivalOfTheFittest ? 1 : undefined,
				winner: '',
				winningCard: null,
				notice: this.nextRoundNotice,
			};
			this.nextRoundNotice = undefined;

			this.startRoundTimer(round);

			this.rounds.push(round);
			// If this round's judge has already gone, skip it before anyone plays into it.
			queueMicrotask(() => this.checkPresence());
			return round;
		} else {
			console.log(`returning latest active round`);
			return this.rounds.slice(-1)[0];
		}
	}

	/**
	 * Start the play timer for a round. When it runs out with no cards played the round is
	 * skipped (or, for the haiku, the game simply ends); otherwise judging starts with
	 * whatever was played. Parties that chose "No Timer" wait for every player instead.
	 */
	private startRoundTimer(round: RoundInterface): void {
		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
		this.roundTimer = null;
		if (this.roundLength === null) return;

		this.roundTimer = setTimeout(() => {
			if (round.otherPlayerCards?.length === 0) {
				this.roundsIdle += 1;
				if (round.QCard?.id === HAIKU_CARD_ID) {
					// Nobody wrote a haiku: there's no next round to skip to, so the game ends here.
					round.roundState = VIEWING_WINNER;
					round.roundEndTime = new Date();
					this.roundFinishedNotifier(true, 'No haikus played - game over');
					return;
				}
				this.endRound(() => this.roundFinishedNotifier(true, 'Skipping judge!'));
			} else {
				this.roundsIdle = 0;
				this.startJudging(round);
				this.roundFinishedNotifier(true, 'Judge-selection time!');
			}
		}, this.roundLength * 1000);
	}

	/**
	 * Move a round from playing to deciding. Survival of the Fittest decides by elimination
	 * voting, which needs at least two players' cards: with only one player in, that player
	 * simply wins the round. Every other mode goes to the judge (or, in God is Dead, the vote).
	 * Whoever decides gets a countdown of their own.
	 */
	private startJudging(round: RoundInterface): void {
		// Once the caller has finished moving the round on, check the judge (or the voters) are
		// still here: a judge who left earlier in the round would otherwise be waited on forever.
		queueMicrotask(() => this.checkPresence());
		// Playing is over, so the play timer is done.
		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
		this.roundTimer = null;
		if (!this.gameConfig.enabledRules.survivalOfTheFittest) {
			round.roundState = JUDGE_SELECTING;
			this.startJudgingTimer(round);
			return;
		}

		const played = round.otherPlayerCards ?? [];
		const owners = new Set(played.map(card => card.owner?.pID));
		if (owners.size === 1 && played.length > 0) {
			this.winUnopposed(round, played);
			return;
		}

		round.roundState = ELIMINATION_VOTING;
		round.eliminationVotes = {};
		round.eliminatedCards = [];
		round.eliminationRound = 1;
		this.startJudgingTimer(round);
	}

	// Survival of the Fittest: only one player's answer is in the running, so it wins.
	private winUnopposed(round: RoundInterface, answer: Card[]): void {
		const [winningCard] = answer;
		round.roundState = VIEWING_WINNER;
		round.winningCard = winningCard;
		round.winningCards = answer;
		round.winner = winningCard.owner?.name;
		round.roundEndTime = new Date();
		this.awardPoints(round, winningCard, 1);
	}

	/**
	 * Give the judge, or the voters, as long to decide as players had to play. Someone who is
	 * still here but never picks or votes would otherwise hold the round open forever. When time
	 * runs out a judge's round is skipped, as when the judge leaves; a vote is decided by the
	 * votes cast so far, and skipped if there are none. Each Survival elimination gets a fresh
	 * countdown. Parties that chose "No Timer" wait.
	 */
	private startJudgingTimer(round: RoundInterface): void {
		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
		this.roundTimer = null;
		if (this.roundLength === null) return;
		round.judgingStartTime = new Date();
		this.roundTimer = setTimeout(() => {
			this.roundTimer = null;
			// Decided (or moved on) in the meantime: nothing left to time out.
			if (this.rounds.slice(-1)[0] !== round || !round.active) return;
			if (round.roundState === ELIMINATION_VOTING) {
				this.decideVoteOnTimeout(round, round.eliminationVotes, () => this.resolveEliminationVote(round));
			} else if (round.roundState === JUDGE_SELECTING) {
				if (this.gameConfig.enabledRules.godIsDead) this.decideVoteOnTimeout(round, round.votes, () => this.resolveGodIsDeadVote(round));
				else this.skipRound(round, 'timeout');
			}
		}, this.roundLength * 1000);
	}

	// Time's up on a vote: the votes cast so far decide it (the earliest-played answer wins a tie).
	// With no votes at all there's nothing to go on, so nobody scores and the round is skipped.
	private decideVoteOnTimeout(round: RoundInterface, votes: { [sessionID: string]: number } | undefined, resolve: () => { ok: boolean; message: string }): void {
		if (Object.keys(votes ?? {}).length === 0) {
			this.skipRound(round, 'noVotes');
			return;
		}
		const result = resolve();
		this.roundFinishedNotifier(result.ok, result.message);
	}

	// Seconds left on whichever countdown the round is in: playing, or the judge (or voters) deciding.
	private timeLeftIn(round: RoundInterface | null): number {
		if (this.roundLength === null || !round) return 0;
		const deciding = round.roundState === JUDGE_SELECTING || round.roundState === ELIMINATION_VOTING;
		const startedAt = deciding ? round.judgingStartTime : round.roundStartTime;
		if (!startedAt) return 0;
		return Math.max(0, Math.floor(this.roundLength - (Date.now() - Number(startedAt)) / 1000));
	}

	// Give the player who played this card its points for the round.
	private awardPoints(round: RoundInterface, card: Card, points: number): void {
		const player = find(this.players, p => p.pID === card.owner?.pID);
		if (player) player.score += points;
	}

	// Judging passes to the next occupied seat each round (removed players leave gaps), and each
	// rematch starts one seat later than the last game.
	private nextJudgePID(): number {
		const seats = Object.values(this.players).map(p => p.pID as number).sort((a, b) => a - b);
		const lastJudge = this.rounds[this.rounds.length - 1]?.roundJudge?.pID;
		if (lastJudge === undefined) return seats[(this.gameNum - 1) % seats.length];
		return seats.find(pID => pID > lastJudge) ?? seats[0];
	}

	wasRemoved(sessionID: string): boolean {
		return this.removedSessions.has(sessionID);
	}

	// The host pressed Start in the lobby, for the first time or after a removal sent everyone back.
	start(): void {
		this.started = true;
		this.waitingForPlayers = false;
		this.lobbyNotice = undefined;
	}

	/**
	 * The host removes a player for the life of the party. Their hand and any undecided answer go
	 * back in the deck, and the round carries on without them. With fewer than three players left
	 * there's no game to carry on, so everyone goes back to the lobby with their scores.
	 * Returns why it was refused, or null once they're out.
	 */
	removePlayer(hostSessionID: string, pID: unknown, hostCandidates?: Set<string>): string | null {
		if (!this.getPlayer(hostSessionID) || this.getHostSessionID(hostCandidates) !== hostSessionID) {
			return 'Only the host can remove players. If the host just dropped out, try again in a few seconds.';
		}
		const sessionID = Object.keys(this.players).find(s => this.players[s].pID === pID);
		if (!sessionID) return 'That player isn\'t in this party';
		if (sessionID === hostSessionID) return 'You can\'t remove yourself';
		// Scores decide who won, so taking a winner out would un-finish the game.
		if (this.getGameWinners()) return 'The game is over. Start a new one before removing anyone.';

		const player: PlayerInterface = this.players[sessionID];
		const round = this.rounds[this.rounds.length - 1];
		delete this.players[sessionID];
		this.removedSessions.add(sessionID);
		this.ACardDeck = this.ACardDeck.concat(player.cards);
		const notice = `${player.name} was removed by the host.`;
		// Mid-game the round's notice says it; the lobby would only show it to newcomers.
		if (!this.started) this.lobbyNotice = notice;
		logger.info('Player removed by host', { partyCode: this.partyCode, pID: player.pID, playersLeft: Object.keys(this.players).length });

		// The haiku is the last round, so it plays out with whoever is left.
		const inHaiku = round?.active && round.QCard?.id === HAIKU_CARD_ID;
		if (Object.keys(this.players).length < 3 && (this.started || round) && !inHaiku) {
			this.endRound(() => {});
			this.nextRoundNotice = undefined;
			this.started = false;
			this.waitingForPlayers = true;
			this.lobbyNotice = `${notice} You need at least 3 players to carry on. Scores are saved.`;
		} else if (round?.active && round.roundState !== VIEWING_WINNER) {
			round.notice = notice;
			this.withdrawFromRound(round, sessionID, player);
		} else if (round) {
			// Keep what's already waiting to be shown: another removal, or why the last round was skipped.
			this.nextRoundNotice = this.nextRoundNotice ? `${this.nextRoundNotice} ${notice}` : notice;
		}
		return null;
	}

	// Take a removed player's answer and votes out of an undecided round, then move it on if it
	// was only waiting for them.
	private withdrawFromRound(round: RoundInterface, sessionID: string, player: PlayerInterface): void {
		const [withdrawn, kept] = partition(round.otherPlayerCards, card => card.owner?.pID === player.pID);
		const withdrawnIDs = withdrawn.map(card => card.id);
		round.otherPlayerCards = kept;
		this.ACardDeck = this.ACardDeck.concat(withdrawn.map(({ owner, ...card }) => card));
		round.eliminatedCards = round.eliminatedCards?.filter(id => !withdrawnIDs.includes(id));
		// Anyone who voted for the withdrawn answer gets to vote again.
		const stillCounts = (cardID: number, voter: string) => voter !== sessionID && !withdrawnIDs.includes(cardID);
		if (round.votes) round.votes = pickBy(round.votes, stillCounts);
		if (round.eliminationVotes) round.eliminationVotes = pickBy(round.eliminationVotes, stillCounts);

		// No judge, or (in the haiku, which any number can finish) nobody left but the judge.
		const judgeAlone = !!round.roundJudge && Object.keys(this.players).length === 1;
		if (round.roundJudge?.pID === player.pID || judgeAlone) {
			this.skipRound(round, 'removed', player.name);
			return;
		}
		if (round.roundState !== 'players-selecting') {
			const inPlay = kept.filter(card => !round.eliminatedCards?.includes(card.id));
			if (inPlay.length === 0) {
				this.skipRound(round, 'removed', player.name);
				return;
			}
			if (round.roundState === ELIMINATION_VOTING && new Set(inPlay.map(card => card.owner?.pID)).size === 1) {
				this.winUnopposed(round, inPlay);
				return;
			}
		}
		this.checkPresence(this.presentSessions?.() ?? new Set(Object.keys(this.players)));
	}

	/**
	 * The host is the first player to join. If they've left, the earliest-joined player still
	 * connected takes over, so a rematch never depends on someone who is gone.
	 * Without a connected list, the first player is the host.
	 */
	getHostSessionID(connectedSessionIDs?: Set<string>): string | null {
		const bySeat = Object.keys(this.players).sort((a, b) => this.players[a].pID - this.players[b].pID);
		return bySeat.find(s => !connectedSessionIDs || connectedSessionIDs.has(s)) ?? bySeat[0] ?? null;
	}

	/**
	 * Play again: once the game is over, the host starts a new one with the same party and
	 * house rules. Scores reset, decks are reshuffled and everyone gets a new hand. Players who
	 * have left are dropped, so nobody absent is dealt in or made judge; they can rejoin later.
	 */
	async restartGame(sessionID: string, cb: CallbackType, getConnectedSessionIDs?: () => Set<string>): Promise<void> {
		let connectedSessionIDs = getConnectedSessionIDs?.();
		const stayingPlayers = () => Object.keys(this.players).filter(s => !connectedSessionIDs || connectedSessionIDs.has(s));
		if (!this.getPlayer(sessionID)) {
			cb(false, 'Player not found');
			return;
		}
		if (this.getHostSessionID(connectedSessionIDs) !== sessionID) {
			cb(false, 'Only the host can start a new game');
			return;
		}
		if (!this.getGameWinners()) {
			cb(false, 'The game is still going');
			return;
		}
		if (stayingPlayers().length < 3) {
			cb(false, 'A new game needs at least 3 players');
			return;
		}

		const finishedGame = this.gameNum;
		let decks: Awaited<ReturnType<typeof this.loadDecks>>;
		try {
			decks = await this.loadDecks();
		} catch (error) {
			if (!(error instanceof DeckUnavailableError)) throw error;
			cb(false, error.message);
			return;
		}
		// A second request may have restarted the game while the decks loaded. Its decks are
		// already dealt from, so this request must leave them alone.
		if (this.gameNum !== finishedGame) {
			cb(false, 'A new game has already started');
			return;
		}
		// Players may have joined or left while the decks loaded: build the roster from who is here now.
		connectedSessionIDs = getConnectedSessionIDs?.();
		if (stayingPlayers().length < 3) {
			cb(false, 'A new game needs at least 3 players');
			return;
		}

		// The deck may have been cut down since the last game.
		if (this.gameConfig.deckOnly && decks.ACardDeck.length < this.answersNeededFor(stayingPlayers().length)) {
			cb(false, 'The deck no longer has enough answers for everyone here');
			return;
		}

		Object.assign(this, decks);

		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
		this.roundTimer = null;
		this.rounds = [];
		this.roundsIdle = 0;
		this.active = true;
		this.gameNum += 1;
		this.gameStartDate = new Date();
		// Keep seat order but renumber seats 0..n-1: judging rotates by pID, so gaps would skip turns.
		const staying = stayingPlayers().sort((a, b) => this.players[a].pID - this.players[b].pID);
		const players: typeof this.players = {};
		staying.forEach((session, seat) => {
			players[session] = {
				...this.players[session],
				pID: seat,
				score: 0,
				cards: this.ACardDeck.splice(0, this.gameConfig.handSize),
			};
		});
		this.players = players;
		this.nextPID = staying.length;

		logger.info('Game restarted', { partyCode: this.partyCode, gameNum: this.gameNum });
		cb(true, 'New game started');
	}

	/**
	 * Count votes per answer rather than per card: in a Pick 2 or Pick 3 round each player's
	 * answer is several cards, and a vote for any of them is a vote for that answer. Returns the
	 * answer with the most votes (the earliest played wins a tie) as its first card, plus the count.
	 */
	private topVotedAnswer(votes: { [sessionID: string]: number }, cards: Card[]): { card: Card | undefined; votes: number; counts: { [owner: string]: number } } {
		const counts: { [owner: string]: number } = {};
		for (const votedCardID of Object.values(votes)) {
			const owner = cards.find(card => card.id === votedCardID)?.owner?.pID;
			if (owner !== undefined) counts[owner] = (counts[owner] || 0) + 1;
		}
		let best: Card | undefined;
		let bestVotes = 0;
		for (const card of cards) {
			const count = counts[card.owner?.pID ?? -1] || 0;
			if (count > bestVotes) {
				best = card;
				bestVotes = count;
			}
		}
		return { card: best, votes: bestVotes, counts };
	}

	/**
	 * Who won the game, or null while it's still going. The game ends once a decided round
	 * leaves someone at the winning score, or when the Happy Ending haiku round is decided.
	 * Everyone tied for the top score shares the win.
	 */
	getGameWinners(): string[] | null {
		const latestRound = this.rounds[this.rounds.length - 1];
		if (latestRound?.roundState !== VIEWING_WINNER) return null;

		const scores = Object.values(this.players).map(p => ({ name: p.name as string, score: p.score }));
		const topScore = Math.max(0, ...scores.map(s => s.score));
		const haikuDecided = latestRound.QCard?.id === HAIKU_CARD_ID;
		if (!haikuDecided && topScore < this.gameConfig.winningScore) return null;
		return scores.filter(s => s.score === topScore).map(s => s.name);
	}

	// return true if player with session id is round judge
	isRoundJudge(sessionID: string, round: RoundInterface | null): boolean {
		let player = this.getPlayer(sessionID);
		return !!(player && round?.roundJudge?.pID === player?.pID);
	}

	/**
	 * The round's answers as players may see them. Until the winner is shown, nobody learns who played
	 * what: each answer's owner becomes a stand-in id (its lowest card ID, which comes from a shuffled
	 * deck, so it says nothing about seats), the same on every screen and for the whole round. Answers
	 * are sent in stand-in order too, since the order they were played in would give players away; the
	 * cards inside an answer keep the player's order, which decides which blank each one fills.
	 *
	 * Until judging starts, only how many players have answered is sent: one blank card each, numbered
	 * from 1. Card IDs are left out along with the text, since cards return to the deck and an ID can
	 * be matched to text seen in an earlier round.
	 */
	private answersAsShown(round: RoundInterface | null): PlayerRoundState['otherPlayerCards'] {
		const answers = round?.otherPlayerCards;
		if (!answers || round?.roundState === VIEWING_WINNER) return answers;
		if (round?.roundState !== JUDGE_SELECTING && round?.roundState !== ELIMINATION_VOTING) {
			const answered = new Set(answers.map(card => card.owner?.pID ?? card.id)).size;
			return Array.from({ length: answered }, (_, i) => ({ cardType: 'A', owner: { pID: i + 1 } }));
		}
		const standIn: { [pID: number]: number } = {};
		for (const card of answers) {
			const pID = card.owner?.pID;
			if (pID !== undefined) standIn[pID] = Math.min(standIn[pID] ?? card.id, card.id);
		}
		return answers
			.map(({ owner, ...card }): Card => owner ? { ...card, owner: { pID: standIn[owner.pID] } } : card)
			.sort((a, b) => (a.owner?.pID ?? a.id) - (b.owner?.pID ?? b.id)); // stable, so each answer keeps its order
	}

	// Return the round state for the player with given sessionID
	// if the player is not in the game, return null
	getPlayerRoundState(sessionID: string, connectedSessionIDs?: Set<string>): PlayerRoundState | null {
		let player = this.getPlayer(sessionID);
		// Back in the lobby after a removal: null sends the game screen there too.
		if (player == null || this.waitingForPlayers) return null;

		let latestRound = this.getLatestRound();
		// God is Dead / Survival of the Fittest: everyone is a player, no judge
		let roundRole = (this.gameConfig.enabledRules.godIsDead || this.gameConfig.enabledRules.survivalOfTheFittest || !this.isRoundJudge(sessionID, latestRound)) ? PLAYER : JUDGE;
		let playerChoice = find(latestRound?.otherPlayerCards, card => card?.owner?.pID === player?.pID) || null;
		let otherPlayerCards = this.answersAsShown(latestRound);
		let cards = player.cards;
		let QCard = latestRound?.QCard;
		let roundNum = latestRound?.roundNum;
		// The stored judge is the whole player, hand included: send only who they are.
		let roundJudge = latestRound?.roundJudge && { name: latestRound.roundJudge.name, pID: latestRound.roundJudge.pID };
		let winningCard = latestRound?.winningCard;
		let winningCards = latestRound?.winningCards;
		let winner = latestRound?.winner;
		// timeRemaining in seconds
		let timeLeft = this.timeLeftIn(latestRound);
		let roundState;
		console.group(`getPlayerRoundState for ${player.name} in round ${roundNum}`);
		console.log(`roundRole: ${roundRole}`);
		console.log(`playerChoice: ${playerChoice ? playerChoice.text : null}`);
		console.log(`otherPlayerCards: ${otherPlayerCards?.length}`);
		console.log(`cards: ${cards.length}`);
		console.log(`QCard: ${QCard?.text}`);
		console.log(`roundNum: ${roundNum}`);
		console.log(`roundJudge: `, roundJudge);
		console.log(`winningCard: ${winningCard ? winningCard.text : null}`);
		console.log(`winner: ${winner ? winner : null}`);
		console.log(`timeLeft: ${timeLeft}`);
		console.groupEnd();

		if (latestRound?.roundState === JUDGE_SELECTING || latestRound?.roundState === VIEWING_WINNER || latestRound?.roundState === ELIMINATION_VOTING) {
			// Once playing is over, only deciding (by judge or vote) has a countdown.
			if (latestRound.roundState === VIEWING_WINNER || !latestRound.judgingStartTime) timeLeft = 0;
			roundState = latestRound.roundState;
		} else if (roundRole == JUDGE) {
			roundState = JUDGE_WAITING;
		} else if (playerChoice != null) {
			roundState = PLAYER_WAITING;
		} else {
			roundState = PLAYER_SELECTING;
		}

		// Build player scores array for leaderboard
		const playerScores = Object.values(this.players).map(p => ({
			name: p.name,
			score: p.score,
			pID: p.pID
		}));

		return {
			cards,
			currentPlayerName: player.name,
			currentPlayerID: player.pID,
			gameConfig: this.gameConfig,
			otherPlayerCards,
			playerChoice,
			QCard,
			roundState,
			roundRole,
			roundJudge,
			roundNum,
			timeLeft,
			eliminatedCards: latestRound?.eliminatedCards,
			eliminationRound: latestRound?.eliminationRound,
			notice: latestRound?.notice,
			rankings: latestRound?.rankings,
			winner,
			winningCard,
			winningCards,
			playerScores,
			gameWinners: this.getGameWinners(),
			gameNum: this.gameNum,
			hostName: this.players[this.getHostSessionID(connectedSessionIDs) ?? '']?.name,
			isHost: this.getHostSessionID(connectedSessionIDs) === sessionID,
		};
	}

	/**
	 * The round as a shared screen shows it (see PublicRoundState): no hand, and answers only as
	 * every player already sees them. Null until the host starts, so a screen opened in the lobby
	 * can't start round 1. Once playing it may create the next round, as a player's fetch does:
	 * creating one broadcasts nothing, so a screen that fetched first would otherwise be left on
	 * the last winner.
	 */
	getPublicRoundState(connectedSessionIDs?: Set<string>): PublicRoundState | null {
		if (!this.started || this.waitingForPlayers) return null;
		const present = this.presentSessions?.();
		// With every player gone, a new round would be skipped at once (its judge is absent), and the
		// skip's broadcast would bring the screen straight back to make another. Show the last one.
		const last = this.rounds[this.rounds.length - 1];
		const wouldCreate = !last || (!last.active && !this.getGameWinners());
		const anyoneHere = !present || Object.keys(this.players).some(s => present.has(s));
		const round = wouldCreate && !anyoneHere ? last : this.getLatestRound();
		if (!round) return null;
		const deciding = round.roundState === JUDGE_SELECTING || round.roundState === ELIMINATION_VOTING;
		const seated = Object.values(this.players);
		// Who the round is waiting on, by the same rule that moves it on: players still here (or
		// in their grace period), plus anyone who answered before leaving. Never the judge.
		const answeredPIDs = new Set(round.otherPlayerCards?.map(card => card.owner?.pID));
		const expected = Object.keys(this.players).filter(s => {
			const player = this.players[s];
			return player.pID !== round.roundJudge?.pID && (!present || present.has(s) || answeredPIDs.has(player.pID));
		}).length;
		return {
			// Rounds store 'players-selecting' while open; the shared screen uses the players' word for it.
			roundState: deciding || round.roundState === VIEWING_WINNER ? round.roundState : PLAYER_SELECTING,
			roundNum: round.roundNum,
			gameNum: this.gameNum,
			QCard: round.QCard,
			judgeName: round.roundJudge?.name ?? null,
			answers: this.answersAsShown(round) ?? [],
			answersExpected: expected,
			timeLeft: round.roundState === VIEWING_WINNER || (deciding && !round.judgingStartTime) ? 0 : this.timeLeftIn(round),
			enabledRules: this.gameConfig.enabledRules,
			winningScore: this.gameConfig.winningScore,
			notice: round.notice,
			eliminatedCards: round.eliminatedCards,
			eliminationRound: round.eliminationRound,
			rankings: round.rankings,
			winner: round.winner,
			winningCards: round.winningCards ?? (round.winningCard ? [round.winningCard] : null),
			gameWinners: this.getGameWinners(),
			hostName: this.players[this.getHostSessionID(connectedSessionIDs) ?? '']?.name ?? null,
			playerScores: seated.map(p => ({ name: p.name, score: p.score, pID: p.pID })),
		};
	}

	playCard(cardIDs: number | number[], sessionID: string, cb: CallbackType): void {
		// Normalize to array
		const cardIDArray = Array.isArray(cardIDs) ? cardIDs : [cardIDs];

		// Validate player exists
		let player = this.getPlayer(sessionID);
		if (player === null) {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				reason: 'player_not_found',
				partyCode: this.partyCode
			});
			cb(false, 'You are not a player in this game');
			return;
		}

		// Validate game state
		let latestRound = this.getLatestRound();
		if (!latestRound) {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				reason: 'no_active_round',
				partyCode: this.partyCode
			});
			cb(false, 'No active round found');
			return;
		}

		// Validate round state
		if (latestRound.roundState !== 'players-selecting') {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				reason: 'wrong_round_state',
				currentState: latestRound.roundState,
				partyCode: this.partyCode
			});
			cb(false, 'Cannot play card in current game phase');
			return;
		}

		// Validate player is not the judge
		if (this.isRoundJudge(sessionID, latestRound)) {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				reason: 'judge_cannot_play',
				partyCode: this.partyCode
			});
			cb(false, 'Judge cannot play cards');
			return;
		}

		// Validate correct number of cards
		const requiredCards = latestRound.QCard?.numAnswers || 1;
		if (cardIDArray.length !== requiredCards) {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				reason: 'wrong_card_count',
				required: requiredCards,
				provided: cardIDArray.length,
				partyCode: this.partyCode
			});
			cb(false, `This question requires exactly ${requiredCards} card${requiredCards > 1 ? 's' : ''}`);
			return;
		}

		// Validate card ownership for all cards
		const cards: typeof player.cards = [];
		for (const cardID of cardIDArray) {
			const card = find(player?.cards, (c): boolean => c?.id === cardID);
			if (card === undefined) {
				logger.warn('Invalid playCard attempt', {
					sessionID,
					cardIDs: cardIDArray,
					playerName: player.name,
					reason: 'card_not_owned',
					missingCardID: cardID,
					playerCards: player.cards.map(c => c.id),
					partyCode: this.partyCode
				});
				cb(false, 'You do not own one or more of these cards');
				return;
			}
			cards.push(card);
		}

		// Validate player hasn't already played
		const existingCard = find(latestRound.otherPlayerCards, card => card?.owner?.pID === player?.pID);
		if (existingCard) {
			logger.warn('Invalid playCard attempt', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				reason: 'already_played',
				partyCode: this.partyCode
			});
			cb(false, 'You have already played a card this round');
			return;
		}

		// All validations passed - execute the card play
		try {
			const playerSize = Object.keys(this.players).length;

			// Remove cards from player's hand
			for (const cardID of cardIDArray) {
				remove(player.cards, c => c.id === cardID);
			}

			// Add all cards to round (with same owner)
			for (const card of cards) {
				latestRound?.otherPlayerCards?.push({
					...card,
					owner: { 'name': player.name, 'pID': player.pID }
				});
			}

			// Refill to the hand size. A Packing Heat extra card counts toward it, so the
			// player's hand returns to normal size instead of staying one card bigger.
			const replacementCount = Math.min(Math.max(0, this.gameConfig.handSize - player.cards.length), this.ACardDeck.length);
			if (replacementCount > 0) {
				player.cards = player.cards.concat(this.ACardDeck.splice(0, replacementCount));
			}

			logger.info('Cards played successfully', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				cardsPlayed: cardIDArray.length,
				totalPlayers: playerSize,
				partyCode: this.partyCode
			});

			// Check if all players have played (count unique players who submitted)
			const uniquePlayersPIDs = new Set(
				latestRound?.otherPlayerCards?.map(card => card.owner?.pID).filter(pID => pID !== undefined)
			);
			// God is Dead / Survival of the Fittest: All players must submit (no judge). Traditional: playerSize - 1 (excluding judge)
			const requiredPlayers = (this.gameConfig.enabledRules.godIsDead || this.gameConfig.enabledRules.survivalOfTheFittest) ? playerSize : (playerSize - 1);
			const allPlayersSubmitted = uniquePlayersPIDs.size === requiredPlayers;

			if (allPlayersSubmitted) {
				// Survival of the Fittest: Start elimination voting instead of judge selection
				if (this.gameConfig.enabledRules.survivalOfTheFittest) {
					this.startJudging(latestRound);
					this.roundFinishedNotifier(true, 'All players have played - elimination voting begins');
					cb(true, 'Cards played - elimination voting begins!');
				} else {
					this.startJudging(latestRound);
					this.roundFinishedNotifier(true, 'All players have played - judge selection phase');
					cb(true, 'Cards played - all players ready, judge is selecting');
				}
			} else {
				cb(true, `${cardIDArray.length} card${cardIDArray.length > 1 ? 's' : ''} played successfully`);
			}
		} catch (error) {
			let errorMessage = 'Unknown error';
			if (error instanceof Error) {
				errorMessage = error.message;
			}
			logger.error('Error playing cards', {
				sessionID,
				cardIDs: cardIDArray,
				playerName: player.name,
				error: errorMessage,
				partyCode: this.partyCode
			});
			cb(false, 'Failed to play cards');
		}
	}

	judgeSelectCard(sessionID: string, cardID: number, cb: CallbackType) {
  		// Validate player exists
  		let player = this.getPlayer(sessionID);
  		if (player === null) {
  			logger.warn('Invalid judgeSelectCard attempt', {
  				sessionID,
  				cardID,
  				reason: 'player_not_found',
  				partyCode: this.partyCode
  			});
  			cb(false, 'You are not a player in this game');
  			return;
  		}

  		// Validate game state
  		let latestRound: RoundInterface | null = this.getLatestRound();
  		if (!latestRound) {
  			logger.warn('Invalid judgeSelectCard attempt', {
  				sessionID,
  				cardID,
  				playerName: player.name,
  				reason: 'no_active_round',
  				partyCode: this.partyCode
  			});
  			cb(false, 'No active round found');
  			return;
  		}

  		// God is Dead: Voting mode (all players vote)
  		if (this.gameConfig.enabledRules.godIsDead) {
  			// Validate round state
  			if (latestRound.roundState !== JUDGE_SELECTING) {
  				logger.warn('Invalid vote attempt', {
  					sessionID,
  					cardID,
  					playerName: player.name,
  					reason: 'wrong_round_state',
  					currentState: latestRound.roundState,
  					partyCode: this.partyCode
  				});
  				cb(false, 'Cannot vote in current game phase');
  				return;
  			}

  			// Validate selected card exists in played cards
  			let votedCard = find(latestRound.otherPlayerCards, card => card.id === cardID);
  			if (!votedCard) {
  				logger.warn('Invalid vote attempt', {
  					sessionID,
  					cardID,
  					playerName: player.name,
  					reason: 'card_not_found',
  					availableCards: latestRound?.otherPlayerCards?.map(c => c.id),
  					partyCode: this.partyCode
  				});
  				cb(false, 'Selected card was not played this round');
  				return;
  			}

  			// Initialize votes object if needed
  			if (!latestRound.votes) {
  				latestRound.votes = {};
  			}

  			// Record the vote
  			latestRound.votes[sessionID] = cardID;

  			logger.info('Player voted for card', {
  				sessionID,
  				cardID,
  				playerName: player.name,
  				votedCardText: votedCard.text,
  				totalVotesCast: Object.keys(latestRound.votes).length,
  				partyCode: this.partyCode
  			});

  			const stillToVote = this.votersStillToVote(latestRound.votes);
  			if (stillToVote === 0) {
  				const result = this.resolveGodIsDeadVote(latestRound);
  				cb(result.ok, result.message);
  			} else {
  				const cast = Object.keys(latestRound.votes).length;
  				cb(true, `Vote recorded. ${cast}/${cast + stillToVote} players have voted.`);
  			}
  			return;
  		}

		// Survival of the Fittest: Elimination voting mode
		if (this.gameConfig.enabledRules.survivalOfTheFittest) {
			// Validate round state
			if (latestRound.roundState !== ELIMINATION_VOTING) {
				logger.warn('Invalid elimination vote attempt', {
					sessionID,
					cardID,
					playerName: player.name,
					reason: 'wrong_round_state',
					currentState: latestRound.roundState,
					partyCode: this.partyCode
				});
				cb(false, 'Cannot vote in current game phase');
				return;
			}

			// Get remaining cards (exclude eliminated ones)
			const remainingCards = latestRound.otherPlayerCards?.filter(
				card => !latestRound.eliminatedCards?.includes(card.id)
			) || [];

			// Validate selected card exists in remaining cards
			let votedCard = find(remainingCards, card => card.id === cardID);
			if (!votedCard) {
				logger.warn('Invalid elimination vote attempt', {
					sessionID,
					cardID,
					playerName: player.name,
					reason: 'card_not_found_or_eliminated',
					availableCards: remainingCards.map(c => c.id),
					partyCode: this.partyCode
				});
				cb(false, 'Selected card was not played or has been eliminated');
				return;
			}

			// Initialize elimination votes object if needed
			if (!latestRound.eliminationVotes) {
				latestRound.eliminationVotes = {};
			}

			// Record the elimination vote
			latestRound.eliminationVotes[sessionID] = cardID;

			logger.info('Player voted to eliminate card', {
				sessionID,
				cardID,
				playerName: player.name,
				votedCardText: votedCard.text,
				totalVotesCast: Object.keys(latestRound.eliminationVotes).length,
				eliminationRound: latestRound.eliminationRound,
				partyCode: this.partyCode
			});

			const stillToVote = this.votersStillToVote(latestRound.eliminationVotes);
			if (stillToVote === 0) {
				const result = this.resolveEliminationVote(latestRound);
				cb(result.ok, result.message);
			} else {
				const cast = Object.keys(latestRound.eliminationVotes).length;
				cb(true, `Elimination vote recorded. ${cast}/${cast + stillToVote} players have voted.`);
			}
			return;
		}

  		if (this.gameConfig.enabledRules.seriousBusiness) {
  			cb(false, 'Serious Business is on: rank the top answers instead');
  			return;
  		}

  		// Traditional mode: Judge selects winner
  		// Validate player is the judge
  		if (!this.isRoundJudge(sessionID, latestRound)) {
  			logger.warn('Invalid judgeSelectCard attempt', {
  				sessionID,
  				cardID,
  				playerName: player.name,
  				reason: 'not_judge',
  				actualJudge: latestRound.roundJudge?.name,
  				partyCode: this.partyCode
  			});
  			cb(false, 'You are not the judge for this round');
  			return;
  		}

  		// Validate round state
  		if (latestRound.roundState !== JUDGE_SELECTING) {
  			logger.warn('Invalid judgeSelectCard attempt', {
  				sessionID,
  				cardID,
  				playerName: player.name,
  				reason: 'wrong_round_state',
  				currentState: latestRound.roundState,
  				partyCode: this.partyCode
  			});
  			cb(false, 'Cannot select winner in current game phase');
  			return;
  		}

  		// Validate selected card exists in played cards
  		let winningCard = find(latestRound.otherPlayerCards, card => card.id === cardID);
  		if (!winningCard) {
  			logger.warn('Invalid judgeSelectCard attempt', {
  				sessionID,
  				cardID,
  				playerName: player.name,
  				reason: 'card_not_found',
  				availableCards: latestRound?.otherPlayerCards?.map(c => c.id),
  				partyCode: this.partyCode
  			});
  			cb(false, 'Selected card was not played this round');
  			return;
  		}

  		// All validations passed - execute the selection
  		try {
  			// Find ALL cards from the winning player (for multi-card submissions)
  			const winningPlayerPID = winningCard.owner?.pID;
  			const allWinningCards = latestRound.otherPlayerCards?.filter(
  				card => card.owner?.pID === winningPlayerPID
  			) || [];

  			clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
  			this.roundTimer = null;
  			latestRound.roundState = VIEWING_WINNER;
  			latestRound.winningCard = winningCard; // First card clicked (for backwards compatibility)
  			latestRound.winningCards = allWinningCards; // All cards from winning player
  			latestRound.winner = winningCard.owner?.name;
  			latestRound.roundEndTime = new Date();

  			this.awardPoints(latestRound, winningCard, 1);

  			this.roundsIdle = 0;

  			logger.info('Judge selected winning card(s)', {
  				sessionID,
  				cardID,
  				judgeName: player.name,
  				winnerName: latestRound.winner,
  				winningCardText: winningCard.text,
  				totalWinningCards: allWinningCards.length,
  				roundNum: latestRound.roundNum,
  				partyCode: this.partyCode
  			});

  			cb(true, `${latestRound.winner} won this round!`);
  		} catch (error) {
			let errorMessage = 'Unknown error';
			if (error instanceof Error) {
				errorMessage = error.message;
			}
  			logger.error('Error in judge selection', {
  				sessionID,
  				cardID,
  				judgeName: player.name,
  				error: errorMessage,
  				partyCode: this.partyCode
  			});
  			cb(false, 'Failed to select winning card');
  		}
  	}
	
	/**
	 * Serious Business: the judge ranks the best answers, best first, for 3, 2 and 1 points.
	 * Each card ID stands for its player's whole answer (both cards on a Pick 2). The judge
	 * ranks three answers, or every answer when fewer than three players played.
	 */
	judgeRankCards(sessionID: string, cardIDs: unknown, cb: CallbackType): void {
		const round = this.getLatestRound();
		const reject = (reason: string, message: string) => {
			logger.warn('Invalid judgeRankCards attempt', { sessionID, cardIDs, reason, partyCode: this.partyCode });
			cb(false, message);
		};
		if (!this.gameConfig.enabledRules.seriousBusiness) return reject('rule_off', 'Serious Business is not on');
		if (!round || !this.getPlayer(sessionID)) return reject('no_round_or_player', 'No active round found');
		if (!this.isRoundJudge(sessionID, round)) return reject('not_judge', 'You are not the judge for this round');
		if (round.roundState !== JUDGE_SELECTING) return reject('wrong_round_state', 'Cannot rank answers in current game phase');

		const played = round.otherPlayerCards ?? [];
		const answers = new Set(played.map(card => card.owner?.pID)).size;
		const needed = Math.min(RANKED_POINTS.length, answers);
		if (needed === 0) return reject('no_answers', 'There are no answers to rank');
		if (!Array.isArray(cardIDs) || cardIDs.length !== needed) {
			return reject('wrong_length', `Rank the top ${needed} answers`);
		}
		const ranked = cardIDs.map(id => find(played, card => card.id === id));
		if (ranked.some(card => !card)) return reject('card_not_found', 'Selected card was not played this round');
		const owners = ranked.map(card => card?.owner?.pID);
		if (new Set(owners).size !== owners.length) return reject('duplicate_player', 'Each answer can only be ranked once');

		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
		this.roundTimer = null;
		round.rankings = (ranked as Card[]).map((card, place) => {
			this.awardPoints(round, card, RANKED_POINTS[place]);
			return {
				name: card.owner?.name ?? '',
				points: RANKED_POINTS[place],
				cards: played.filter(c => c.owner?.pID === card.owner?.pID),
			};
		});
		const [first] = round.rankings;
		round.roundState = VIEWING_WINNER;
		round.winningCard = first.cards[0];
		round.winningCards = first.cards;
		round.winner = first.name;
		round.roundEndTime = new Date();
		this.roundsIdle = 0;

		logger.info('Judge ranked answers', {
			sessionID,
			ranking: round.rankings.map(r => ({ name: r.name, points: r.points })),
			roundNum: round.roundNum,
			partyCode: this.partyCode
		});
		cb(true, `${round.winner} won this round!`);
	}

	endRound(cb: CallbackType) {
		if (this.getGameWinners()) {
			cb(false, 'The game is over');
			return;
		}
		let latestRound = this.getLatestRound();
		if (latestRound) {
			clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
			latestRound.active = false;

			let cardsPlayed: Card[] = [];
			latestRound?.otherPlayerCards?.forEach((card) => cardsPlayed.push({ ...card }));
			cardsPlayed.map(card => delete card.owner);
			this.ACardDeck = this.ACardDeck.concat(cardsPlayed);
			this.QCardDeck = (latestRound.QCard) ? this.QCardDeck.concat(latestRound.QCard) : this.QCardDeck;
			cb(true, `Round ${latestRound.roundNum} successfully finished`);
		} else {
			cb(false, `Cannot endRound(), since no rounds exist for the following game!`);
		}
	}

	shuffleCard(sessionID: string, srcCardIDIndex: number, destCardIDIndex: number, cb: CallbackType): void {
		let player: PlayerInterface | null = this.getPlayer(sessionID);
		if (player === null) {
			cb(false, `cannot shuffle card! ${sessionID} not a player in game!`);
			return;
		}
		let newCardOrder = [...player.cards];
		newCardOrder.splice(srcCardIDIndex, 1);
		newCardOrder.splice(destCardIDIndex, 0, player.cards[srcCardIDIndex]);
		player.cards = newCardOrder;
		cb(true, `shuffled ${srcCardIDIndex} <=> ${destCardIDIndex} for ${player.name}`);
	}

	/**
	 * Never Have I Ever: Discard a card and draw a replacement
	 */
	discardCard(sessionID: string, cardID: number, cb: CallbackType): void {
		if (this.getGameWinners()) {
			cb(false, 'The game is over');
			return;
		}

		// Check if rule is enabled
		if (!this.gameConfig.enabledRules.neverHaveIEver) {
			cb(false, 'Never Have I Ever rule is not enabled');
			return;
		}

		const player = this.getPlayer(sessionID);
		if (!player) {
			cb(false, 'Player not found');
			return;
		}

		// Find and remove the card
		const cardIndex = player.cards.findIndex(c => c.id === cardID);
		if (cardIndex === -1) {
			cb(false, 'Card not in your hand');
			return;
		}

		const discardedCard = player.cards.splice(cardIndex, 1)[0];

		// Return card to deck
		this.ACardDeck.push(discardedCard);
		this.ACardDeck = shuffle(this.ACardDeck);

		// Draw replacement card
		if (this.ACardDeck.length > 0) {
			const newCard = this.ACardDeck.shift();
			if (newCard) {
				player.cards.push(newCard);
			}
		}

		logger.info('Never Have I Ever: Card discarded', {
			partyCode: this.partyCode,
			playerName: player.name,
			cardText: discardedCard.text
		});

		cb(true, JSON.stringify({
			playerName: player.name,
			cardText: discardedCard.text
		}));
	}

	/**
	 * Rebooting the Universe: Trade a point for a completely new hand
	 */
	rebootHand(sessionID: string, cb: CallbackType): void {
		if (this.getGameWinners()) {
			cb(false, 'The game is over');
			return;
		}

		// Check if rule is enabled
		if (!this.gameConfig.enabledRules.rebootingTheUniverse) {
			cb(false, 'Rebooting the Universe rule is not enabled');
			return;
		}

		const player = this.getPlayer(sessionID);
		if (!player) {
			cb(false, 'Player not found');
			return;
		}

		// Check if player has points to trade
		if (player.score < 1) {
			cb(false, 'You need at least 1 point to reboot your hand');
			return;
		}

		player.score -= 1;

		// Return current hand to deck
		this.ACardDeck.push(...player.cards);
		this.ACardDeck = shuffle(this.ACardDeck);

		// Clear player's hand
		player.cards = [];

		// Draw new hand
		const handSize = this.gameConfig.handSize;
		for (let i = 0; i < handSize && this.ACardDeck.length > 0; i++) {
			const newCard = this.ACardDeck.shift();
			if (newCard) {
				player.cards.push(newCard);
			}
		}

		logger.info('Rebooting the Universe: Player traded point for new hand', {
			partyCode: this.partyCode,
			playerName: player.name,
			pointsRemaining: player.score,
			newHandSize: player.cards.length
		});

		cb(true, `Traded 1 point for a completely new hand (${player.cards.length} cards)`);
	}

	/**
	 * Packing Heat: before a multi-choice prompt (Pick 2, Pick 3...), every player
	 * except the judge draws one extra card.
	 */
	private dealPackingHeat(qCard: Card | undefined, judgePID: number | undefined): void {
		if (!this.gameConfig.enabledRules.packingHeat || !qCard?.numAnswers || qCard.numAnswers <= 1) {
			return;
		}

		logger.info('Packing Heat: Dealing extra card for multi-choice round', {
			partyCode: this.partyCode,
			roundNum: this.rounds.length + 1,
			pickCount: qCard.numAnswers
		});

		Object.values(this.players).forEach((player: any) => {
			if (player.pID === judgePID) {
				return;
			}
			// Someone who keeps missing turns would pile up extras and drain a small deck.
			if (this.gameConfig.deckOnly && player.cards.length > this.gameConfig.handSize) {
				return;
			}
			if (this.ACardDeck.length > 0) {
				player.cards.push(this.ACardDeck.shift());
			}
		});
	}

	endGameWithHaiku(sessionID: string, cb: CallbackType): void {
		if (this.getGameWinners()) {
			cb(false, 'The game is over');
			return;
		}

		// Check if rule is enabled
		if (!this.gameConfig.enabledRules.happyEnding) {
			cb(false, 'Happy Ending rule is not enabled');
			return;
		}

		const player = this.getPlayer(sessionID);
		if (!player) {
			cb(false, 'Player not found');
			return;
		}

		// Check if game is active
		if (!this.active) {
			cb(false, 'Game has already ended');
			return;
		}

		if (this.waitingForPlayers) {
			cb(false, 'You need at least 3 players to carry on');
			return;
		}

		logger.info('Happy Ending: Ending game with haiku', {
			partyCode: this.partyCode,
			initiator: player.name
		});

		// Mark game as inactive
		this.active = false;

		// End the current round if one is active. Read it directly: getLatestRound() would
		// build (and deal Packing Heat for) a fresh round when the last one already ended.
		const latestRound = this.rounds[this.rounds.length - 1];
		if (latestRound?.active) {
			latestRound.active = false;
		}
		// Stop that round's timer so it can't fire mid-haiku and end or skip the haiku round.
		clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);

		// Create the special "Make a Haiku" round
		const haikuCard: Card = {
			id: HAIKU_CARD_ID,
			cardType: 'Q',
			text: 'Make a Haiku.',
			numAnswers: 3,
			expansion: 'Happy Ending'
		};

		// Same rule as normal rounds: no judge in God is Dead or Survival of the Fittest,
		// otherwise one player was silently made judge while their screen said to play.
		const judgeLess = this.gameConfig.enabledRules.godIsDead || this.gameConfig.enabledRules.survivalOfTheFittest;
		const judgeForRound = judgeLess ? undefined : find(this.players, player => player.pID === this.nextJudgePID());

		// The haiku is a Pick 3, so Packing Heat applies like any other multi-choice round.
		this.dealPackingHeat(haikuCard, judgeForRound?.pID);

		const haikuRound: RoundInterface = {
			active: true,
			QCard: haikuCard,
			roundJudge: judgeForRound || null,
			roundState: 'players-selecting',
			roundNum: this.rounds.length + 1,
			otherPlayerCards: [],
			roundStartTime: new Date()
		};

		this.rounds.push(haikuRound);
		this.startRoundTimer(haikuRound);

		// Update all player states to reflect the haiku round
		Object.values(this.players).forEach((p: any) => {
			if (p.pID === judgeForRound?.pID) {
				p.roundState = 'judge-waiting';
			} else {
				p.roundState = 'player-selecting';
			}
		});

		logger.info('Happy Ending: Haiku round created', {
			partyCode: this.partyCode,
			roundNum: haikuRound.roundNum,
			judge: judgeForRound?.name
		});

		cb(true, 'Game ending with Make a Haiku! Create your haiku dramatically.');

		// Notify all players through the round finished notifier
		if (this.roundFinishedNotifier) {
			this.roundFinishedNotifier(true, 'Haiku round started');
		}
	}

	setPresenceProvider(presentSessions: () => Set<string>): void {
		this.presentSessions = presentSessions;
	}

	/**
	 * The game's state as plain JSON, so a restart (a deploy) can bring it back with fromSnapshot.
	 * The round timer, presence hook and round notifier belong to the running process and are
	 * set up again on restore. A new field needs adding here too: Game.test.ts checks for that.
	 */
	toSnapshot() {
		return {
			partyCode: this.partyCode,
			gameConfig: this.gameConfig,
			gameNum: this.gameNum,
			gameStartDate: this.gameStartDate,
			started: this.started,
			active: this.active,
			players: this.players,
			QCardDeck: this.QCardDeck,
			ACardDeck: this.ACardDeck,
			roundLength: this.roundLength,
			rounds: this.rounds,
			roundsIdle: this.roundsIdle,
			nextPID: this.nextPID,
			removedSessions: [...this.removedSessions],
			waitingForPlayers: this.waitingForPlayers,
			lobbyNotice: this.lobbyNotice,
			deckTitle: this.deckTitle,
			nextRoundNotice: this.nextRoundNotice,
		};
	}

	/**
	 * Rebuild a game from toSnapshot's output after it went through JSON. A round in progress
	 * gets a fresh countdown: its players were offline while the server restarted.
	 */
	static fromSnapshot(snapshot: GameSnapshot, roundFinishedNotifier: CallbackType): Game {
		const game = new Game(snapshot.partyCode, 60, roundFinishedNotifier, snapshot.gameConfig);
		const toDate = (value?: Date | string) => value === undefined ? undefined : new Date(value);
		Object.assign(game, {
			...snapshot,
			gameStartDate: new Date(snapshot.gameStartDate),
			removedSessions: new Set(snapshot.removedSessions),
			rounds: snapshot.rounds.map(round => ({
				...round,
				roundStartTime: toDate(round.roundStartTime),
				judgingStartTime: toDate(round.judgingStartTime),
				roundEndTime: toDate(round.roundEndTime),
				// The judge was the seated player object, not a copy: point back at it.
				roundJudge: round.roundJudge
					? find(snapshot.players, player => player.pID === round.roundJudge?.pID) ?? round.roundJudge
					: round.roundJudge,
			})),
		});

		const round = game.rounds.slice(-1)[0];
		if (round?.active && round.roundState === 'players-selecting') {
			round.roundStartTime = new Date();
			game.startRoundTimer(round);
		} else if (round?.active && (round.roundState === JUDGE_SELECTING || round.roundState === ELIMINATION_VOTING)) {
			game.startJudgingTimer(round);
		}
		return game;
	}

	/**
	 * Move a round on when someone it's waiting for has gone (disconnected past the grace
	 * period): a round whose judge has gone is skipped (as soon as it starts, if they were
	 * already gone), cards stop waiting for absent players, and a vote resolves once everyone
	 * present has voted. Runs when a round starts or reaches judging, when a grace period ends,
	 * and after plays and votes.
	 */
	checkPresence(present: Set<string> | undefined = this.presentSessions?.()): void {
		if (!present) return;
		const round = this.rounds.slice(-1)[0];
		if (!round?.active || this.getGameWinners()) return;

		// A round whose judge has gone can never be decided, so don't let anyone play into it.
		const judgeLess = this.gameConfig.enabledRules.godIsDead || this.gameConfig.enabledRules.survivalOfTheFittest;
		if (!judgeLess && (round.roundState === 'players-selecting' || round.roundState === JUDGE_SELECTING)) {
			const judgeSessionID = Object.keys(this.players).find(s => this.players[s].pID === round.roundJudge?.pID);
			if (judgeSessionID && !present.has(judgeSessionID)) {
				this.skipRound(round, 'left');
				return;
			}
		}

		if (round.roundState === 'players-selecting') {
			this.checkAndAdvanceIfAllConnectedPlayersSubmitted(present);
			return;
		}

		// God is Dead decides in JUDGE_SELECTING by vote, Survival in ELIMINATION_VOTING. Wait for at
		// least one vote: with nobody present to vote there is nothing to resolve yet.
		const voting = round.roundState === ELIMINATION_VOTING
			? { votes: round.eliminationVotes, resolve: () => this.resolveEliminationVote(round) }
			: round.roundState === JUDGE_SELECTING && this.gameConfig.enabledRules.godIsDead
				? { votes: round.votes, resolve: () => this.resolveGodIsDeadVote(round) }
				: null;
		if (voting && Object.keys(voting.votes ?? {}).length > 0 && this.votersStillToVote(voting.votes, present) === 0) {
			const result = voting.resolve();
			this.roundFinishedNotifier(result.ok, result.message);
		}
	}

	// Nobody picked a winner (the judge left or ran out of time, nobody voted, or the host removed
	// the judge or the only player with an answer in: that's who `removedName` names), so nobody
	// scores: the played cards go back into the deck (hands were refilled when they were played)
	// and the next round starts with the next judge.
	private skipRound(round: RoundInterface, reason: 'left' | 'timeout' | 'noVotes' | 'removed', removedName?: string): void {
		const judgeName = round.roundJudge?.name ?? 'The judge';
		const why = { left: 'Judge left', timeout: 'Judge ran out of time', noVotes: 'Nobody voted', removed: 'Player removed' }[reason];
		if (round.QCard?.id === HAIKU_CARD_ID) {
			// The Happy Ending haiku is the last round: there's no next round to skip to, so the
			// game ends here, as it does when the timer runs out with no haikus played. Going
			// through endRound would return the haiku to the deck and resume normal play.
			clearTimeout(this.roundTimer as ReturnType<typeof setTimeout>);
			this.roundTimer = null;
			round.roundState = VIEWING_WINNER;
			round.roundEndTime = new Date();
			logger.info(`${why} in the haiku round - game over`, { partyCode: this.partyCode, judgeName });
			this.roundFinishedNotifier(true, `${why} - game over`);
			return;
		}
		// Judge-less votes have no judge to name.
		logger.info(`${why} - skipping round`, { partyCode: this.partyCode, roundNum: round.roundNum, ...(reason !== 'noVotes' && { judgeName }) });
		this.nextRoundNotice = {
			left: `${judgeName} left, so this round was skipped.`,
			timeout: `${judgeName} ran out of time, so this round was skipped.`,
			noVotes: 'Nobody voted, so this round was skipped.',
			removed: `${removedName} was removed by the host, so this round was skipped.`
		}[reason];
		this.endRound(success => this.roundFinishedNotifier(success, `${why} - round skipped`));
	}

	// Players still to vote: everyone active who is here and hasn't voted. Votes already cast by
	// someone who has since left still count.
	private votersStillToVote(votes: { [sessionID: string]: number } = {}, present: Set<string> | undefined = this.presentSessions?.()): number {
		return Object.keys(this.players)
			.filter(s => this.players[s].roundState !== 'inactive' && (!present || present.has(s)))
			.filter(s => votes[s] === undefined)
			.length;
	}

	// God is Dead: everyone has voted, so the answer with the most votes wins.
	private resolveGodIsDeadVote(latestRound: RoundInterface): { ok: boolean; message: string } {
		// Votes count toward the voted card's whole answer (all of its owner's cards).
		const { card: topCard, votes: maxVotes, counts: voteCounts } = this.topVotedAnswer(latestRound.votes ?? {}, latestRound.otherPlayerCards || []);
		const winningCard = topCard;
		if (!winningCard) {
			return { ok: false, message: 'Failed to determine winner' };
		}

		try {
			// Find ALL cards from the winning player (for multi-card submissions)
			const winningPlayerPID = winningCard.owner?.pID;
			const allWinningCards = latestRound.otherPlayerCards?.filter(
				card => card.owner?.pID === winningPlayerPID
			) || [];

			latestRound.roundState = VIEWING_WINNER;
			latestRound.winningCard = winningCard;
			latestRound.winningCards = allWinningCards;
			latestRound.winner = winningCard.owner?.name;
			latestRound.roundEndTime = new Date();

			this.awardPoints(latestRound, winningCard, 1);

			this.roundsIdle = 0;

			logger.info('Voting complete - winner determined', {
				winnerName: latestRound.winner,
				winningCardText: winningCard.text,
				totalWinningCards: allWinningCards.length,
				voteCounts,
				maxVotes,
				roundNum: latestRound.roundNum,
				partyCode: this.partyCode
			});

			return { ok: true, message: `${latestRound.winner} won with ${maxVotes} vote${maxVotes !== 1 ? 's' : ''}!` };
		} catch (error) {
			let errorMessage = 'Unknown error';
			if (error instanceof Error) {
				errorMessage = error.message;
			}
			logger.error('Error determining voting winner', {
				error: errorMessage,
				partyCode: this.partyCode
			});
			return { ok: false, message: 'Failed to determine winner' };
		}
	}

	// Survival of the Fittest: everyone has voted, so the most-voted answer goes out; the last
	// answer standing wins.
	private resolveEliminationVote(latestRound: RoundInterface): { ok: boolean; message: string } {
		// The answer with the most votes goes out whole: every card its owner played.
		const stillIn = (latestRound.otherPlayerCards || []).filter(card => !latestRound.eliminatedCards?.includes(card.id));
		const { card: eliminatedCard, votes: maxVotes, counts: voteCounts } = this.topVotedAnswer(latestRound.eliminationVotes ?? {}, stillIn);
		if (!latestRound.eliminatedCards) {
			latestRound.eliminatedCards = [];
		}
		const eliminatedIDs = stillIn.filter(card => card.owner?.pID === eliminatedCard?.owner?.pID).map(card => card.id);
		latestRound.eliminatedCards.push(...eliminatedIDs);

		logger.info('Answer eliminated', {
			eliminatedCardIDs: eliminatedIDs,
			eliminatedCardText: eliminatedCard?.text,
			voteCounts,
			maxVotes,
			eliminationRound: latestRound.eliminationRound,
			totalEliminated: latestRound.eliminatedCards.length,
			partyCode: this.partyCode
		});

		// Update remaining cards
		const updatedRemainingCards = latestRound.otherPlayerCards?.filter(
			card => !latestRound.eliminatedCards?.includes(card.id)
		) || [];

		// One answer left (one owner, however many cards): that's the winner.
		const remainingAnswers = new Set(updatedRemainingCards.map(card => card.owner?.pID ?? card.id)).size;
		if (remainingAnswers === 1) {
			const winningCard = updatedRemainingCards[0];
			const winningPlayerPID = winningCard.owner?.pID;
			const allWinningCards = latestRound.otherPlayerCards?.filter(
				card => card.owner?.pID === winningPlayerPID
			) || [];

			latestRound.roundState = VIEWING_WINNER;
			latestRound.winningCard = winningCard;
			latestRound.winningCards = allWinningCards;
			latestRound.winner = winningCard.owner?.name;
			latestRound.roundEndTime = new Date();

			this.awardPoints(latestRound, winningCard, 1);

			this.roundsIdle = 0;

			logger.info('Survival of the Fittest complete - winner determined', {
				winnerName: latestRound.winner,
				winningCardText: winningCard.text,
				totalEliminationRounds: latestRound.eliminationRound,
				roundNum: latestRound.roundNum,
				partyCode: this.partyCode
			});

			return { ok: true, message: `${latestRound.winner} won! Last answer standing!` };
		} else {
			// More cards remain - start next elimination round
			latestRound.eliminationVotes = {}; // Clear votes for next round
			latestRound.eliminationRound = (latestRound.eliminationRound || 0) + 1;
			this.startJudgingTimer(latestRound);

			logger.info('Starting next elimination round', {
				eliminationRound: latestRound.eliminationRound,
				remainingAnswers,
				partyCode: this.partyCode
			});

			return { ok: true, message: `Answer eliminated! ${remainingAnswers} answer${remainingAnswers !== 1 ? 's' : ''} remaining. Vote again!` };
		}
	}

	/**
	 * Check if all connected players have submitted their cards
	 * If yes, advance to judge-selecting phase
	 * Called when a player disconnects to avoid blocking the game
	 */
	checkAndAdvanceIfAllConnectedPlayersSubmitted(connectedSessionIDs: Set<string>): void {
		const latestRound = this.getLatestRound();

		// Only check if we're in players-selecting phase
		if (!latestRound || latestRound.roundState !== 'players-selecting') {
			return;
		}

		// Get all player sessionIDs in this game
		const allPlayerSessionIDs = Object.keys(this.players);

		// Filter to only connected players
		const connectedPlayerSessionIDs = allPlayerSessionIDs.filter(sid => connectedSessionIDs.has(sid));

		// Find judge sessionID
		const judgeSessionID = allPlayerSessionIDs.find(sid =>
			this.players[sid].pID === latestRound.roundJudge?.pID
		);

		// Count connected non-judge players
		const connectedNonJudgePlayers = connectedPlayerSessionIDs.filter(sid => sid !== judgeSessionID);

		// Get unique players who have submitted cards
		const submittedPlayerPIDs = new Set(
			latestRound.otherPlayerCards?.map(card => card.owner?.pID).filter(pID => pID !== undefined)
		);

		// Check if all connected non-judge players have submitted
		const allConnectedPlayersSubmitted = connectedNonJudgePlayers.every(sid => {
			const player = this.players[sid];
			return player && submittedPlayerPIDs.has(player.pID);
		});

		if (allConnectedPlayersSubmitted && connectedNonJudgePlayers.length > 0) {
			logger.info('All connected players submitted - advancing round', {
				partyCode: this.partyCode,
				roundNum: latestRound.roundNum,
				connectedPlayers: connectedNonJudgePlayers.length,
				submittedPlayers: submittedPlayerPIDs.size
			});

			this.startJudging(latestRound);
			this.roundFinishedNotifier(true, 'All connected players have played - judge selection phase');
		}
	}
}

// toSnapshot's output. Through JSON its dates arrive as strings; fromSnapshot turns them back.
export type GameSnapshot = ReturnType<Game['toSnapshot']>;

export default Game;
