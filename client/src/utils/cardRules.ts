import { cardName, RANKS, rankPlural } from '@/components/PlayingCard/PlayingCard';
import { CardRules, DEFAULT_CARD_RULES, EightsState, Power } from '@/types';
import { cleanLine } from '@/utils/deck';

// The Crazy Eights rules in plain words, shared by the lobby and the game.

export const ranksWith = (rules: CardRules, power: Power) => RANKS.filter(rank => rules.powers[rank] === power);

// What picking a card will do, said before it's played. A wild card asks for a suit instead.
export const POWER_EFFECTS: Partial<Record<Power, string>> = {
	skip: 'Skips the next player.',
	reverse: 'Changes the direction of play.',
	drawTwo: 'The next player draws two and misses their turn.',
};

export const goalText = (playTo: number) => playTo === 1 ? 'One round decides the game.' : `First to ${playTo} points wins.`;

export const describeRules = (rules: CardRules): string[] => {
	const { handSize, maxDraws, playTo } = rules;
	const say = (power: Power, does: string) => {
		const names = ranksWith(rules, power).map(rankPlural).join(' and ');
		return names && `${names[0].toUpperCase()}${names.slice(1)} ${does}`;
	};
	return [
		say('wild', 'are wild: play one on anything and pick the next suit.') || 'No cards are wild.',
		say('skip', 'skip the next player.'),
		say('reverse', 'change the direction of play. With two players, you go again.'),
		say('drawTwo', 'make the next player draw two and miss their turn.'),
		handSize ? `Everyone starts with ${handSize} cards.` : 'Everyone starts with 5 cards, or 7 with two players.',
		maxDraws === 1 ? 'You can draw 1 card a turn.' : `You can draw up to ${maxDraws} cards a turn.`,
		goalText(playTo),
	].filter(Boolean);
};

// Two sets of rules that read the same are the same.
export const rulesChanged = (rules: CardRules) => describeRules(rules).join() !== describeRules(DEFAULT_CARD_RULES).join();

// What the latest card did to somebody, or null if it did nothing special.
export const describeLastPlay = ({ lastPlay, rules, players, me }: { lastPlay: EightsState['lastPlay']; rules: CardRules; players: { pID: number; name: string }[]; me: number }): string | null => {
	if (!lastPlay) return null;
	const { player, card, missed, drew } = lastPlay;
	const nameOf = (pID: number) => pID === me ? 'You' : players.find(p => p.pID === pID)?.name ?? 'Someone';
	const played = `${nameOf(player)} played the ${cardName(card)}`;
	if (missed !== undefined) return `${played}. ${nameOf(missed)} ${drew ? `drew ${drew} ${drew === 1 ? 'card' : 'cards'} and ` : ''}missed a turn.`;
	return rules.powers[card[1]] === 'reverse' ? `${played} and changed the direction of play.` : null;
};

// Limits the server enforces (server/src/games/crazyEights/rules.ts).
export const MAX_GAME_NAME_LENGTH = 40;
const POWER_LIMITS: Record<Power, number> = { wild: 2, skip: 2, reverse: 2, drawTwo: 1 };
const POWERS = Object.keys(POWER_LIMITS) as Power[];

// The link is the game: nothing is saved anywhere. It all goes after the #, which browsers don't
// send to servers.
export const gameLink = (rules: CardRules): string => {
	const params = new URLSearchParams();
	if (rules.name) params.set('name', rules.name);
	for (const power of POWERS) {
		const ranks = ranksWith(rules, power).join('');
		if (ranks) params.set(power, ranks);
	}
	if (rules.handSize) params.set('deal', String(rules.handSize));
	params.set('draws', String(rules.maxDraws));
	params.set('to', String(rules.playTo));
	return `${window.location.origin}/play#${params}`;
};

// Null for a link that's damaged, rather than guessing at a different game.
export const readGameLink = (hash: string): CardRules | null => {
	const params = new URLSearchParams(hash.slice(1));
	const powers: CardRules['powers'] = {};
	for (const power of POWERS) {
		const ranks = [...params.get(power) ?? ''];
		if (ranks.length > POWER_LIMITS[power]) return null;
		for (const rank of ranks) {
			if (!RANKS.includes(rank) || powers[rank]) return null;
			powers[rank] = power;
		}
	}
	const oneOf = (key: string, allowed: number[]) => allowed.find(known => String(known) === params.get(key));
	const name = cleanLine(params.get('name') ?? '');
	const handSize = oneOf('deal', [3, 5, 7]);
	const maxDraws = oneOf('draws', [1, 2, 3, 4, 5]);
	const playTo = oneOf('to', [1, 50, 100, 200]);
	if (name.length > MAX_GAME_NAME_LENGTH || (params.has('deal') && !handSize) || !maxDraws || !playTo) return null;
	return { ...(name && { name }), powers, ...(handSize && { handSize }), maxDraws, playTo };
};
