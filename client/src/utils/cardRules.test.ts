import { describe, expect, it } from 'vitest';
import { CardRules, DEFAULT_CARD_RULES } from '@/types';
import { describeLastPlay, describeRules, gameLink, readGameLink, rulesChanged } from './cardRules';

const rules: CardRules = { powers: { 8: 'wild', 2: 'drawTwo', J: 'skip', T: 'reverse', A: 'reverse' }, handSize: 3, maxDraws: 1, playTo: 1 };

describe('describeRules', () => {
	it('puts Crazy Eights in words', () => {
		expect(describeRules(DEFAULT_CARD_RULES)).toEqual([
			'8s are wild: play one on anything and pick the next suit.',
			'Everyone starts with 5 cards, or 7 with two players.',
			'You can draw up to 5 cards a turn.',
			'First to 100 points wins.',
		]);
	});

	it('names every power and number that was changed', () => {
		expect(describeRules(rules)).toEqual([
			'8s are wild: play one on anything and pick the next suit.',
			'Jacks skip the next player.',
			'10s and aces change the direction of play. With two players, you go again.',
			'2s make the next player draw two and miss their turn.',
			'Everyone starts with 3 cards.',
			'You can draw 1 card a turn.',
			'One round decides the game.',
		]);
	});

	it('says so when nothing is wild', () => {
		expect(describeRules({ ...rules, powers: {} })[0]).toBe('No cards are wild.');
	});
});

describe('rulesChanged', () => {
	it('is only true when something differs from Crazy Eights', () => {
		expect(rulesChanged({ playTo: 100, maxDraws: 5, powers: { 8: 'wild' } })).toBe(false);
		expect(rulesChanged({ ...DEFAULT_CARD_RULES, handSize: 5 })).toBe(true);
		expect(rulesChanged({ ...DEFAULT_CARD_RULES, powers: { 8: 'wild', 9: 'wild' } })).toBe(true);
	});
});

describe('describeLastPlay', () => {
	const players = [{ pID: 0, name: 'Alice' }, { pID: 1, name: 'Bob' }, { pID: 2, name: 'Cat' }];
	const say = (lastPlay: Parameters<typeof describeLastPlay>[0]['lastPlay'], me = 2) => describeLastPlay({ lastPlay, rules, players, me });

	it('says what a card did to whom', () => {
		expect(say({ player: 0, card: 'HJ', missed: 1 })).toBe('Alice played the jack of hearts. Bob missed a turn.');
		expect(say({ player: 0, card: 'H2', missed: 1, drew: 2 })).toBe('Alice played the 2 of hearts. Bob drew 2 cards and missed a turn.');
		expect(say({ player: 0, card: 'HT' })).toBe('Alice played the 10 of hearts and changed the direction of play.');
	});

	it('speaks to you when it was you', () => {
		expect(say({ player: 0, card: 'H2', missed: 1, drew: 1 }, 1)).toBe('Alice played the 2 of hearts. You drew 1 card and missed a turn.');
		expect(say({ player: 0, card: 'H2', missed: 1, drew: 0 }, 0)).toBe('You played the 2 of hearts. Bob missed a turn.');
	});

	it('says nothing about ordinary and wild cards, or before the first card', () => {
		expect(say({ player: 0, card: 'H5' })).toBeNull();
		expect(say({ player: 0, card: 'H8' })).toBeNull();
		expect(say(null)).toBeNull();
	});
});

describe('game links', () => {
	const read = (rules: CardRules) => readGameLink(new URL(gameLink(rules)).hash);

	it('hold the whole game after the #, where servers never see it', () => {
		const url = new URL(gameLink({ ...rules, name: 'Twos & threes' }));
		expect(url.pathname + url.search).toBe('/play');
		expect(url.hash).toBe('#name=Twos+%26+threes&wild=8&skip=J&reverse=TA&drawTwo=2&deal=3&draws=1&to=1');
	});

	it.each<[string, CardRules]>([
		['every setting', { ...rules, name: 'Twos are hell' }],
		['Crazy Eights itself', DEFAULT_CARD_RULES],
		['no powers', { powers: {}, maxDraws: 2, playTo: 200 }],
		['a name with symbols', { ...rules, name: '100% #1 "fun" & <b>más</b> + 👩‍👩‍👧?' }],
	])('come back the same with %s', (_label, sent) => expect(read(sent)).toEqual(sent));

	it('tidy the name, and leave out an empty one', () => {
		expect(read({ ...rules, name: '  Twos\n are\u202e hell ' })?.name).toBe('Twos are hell');
		expect(read({ ...rules, name: '   ' })).toEqual(rules);
	});

	it('ignore anything a messaging app adds', () => {
		expect(readGameLink('#wild=8&draws=5&to=100&utm_source=chat')).toEqual(DEFAULT_CARD_RULES);
	});

	it.each([
		['nothing', ''], ['only a #', '#'], ['a link cut short', '#name=Fun&wild=8&dra'], ['an unknown rank', '#wild=1&draws=5&to=100'],
		['a lower-case rank', '#wild=j&draws=5&to=100'], ['three wild ranks', '#wild=789&draws=5&to=100'], ['two draw-two ranks', '#drawTwo=23&draws=5&to=100'],
		['a rank listed twice', '#wild=88&draws=5&to=100'], ['one rank with two powers', '#wild=8&skip=8&draws=5&to=100'],
		['too many draws', '#draws=6&to=100'], ['a fraction', '#draws=1.5&to=100'], ['another score', '#draws=5&to=75'], ['another deal', '#deal=4&draws=5&to=100'],
		['no number', '#draws=&to=100'], ['a number in another form', '#draws=0x5&to=1e2'], ['a long name', `#name=${'x'.repeat(41)}&draws=5&to=100`], ['bad encoding', '#%E0%A4%A&=&&'],
	])('are refused with %s', (_label, hash) => expect(readGameLink(hash)).toBeNull());
});
