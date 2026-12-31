import { cardName, RANKS, rankPlural } from '@/components/PlayingCard/PlayingCard';
import { CardRules, DEFAULT_CARD_RULES, EightsState, Power } from '@/types';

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
