// SITE
export const SITE_NAME = 'Cardi Party';

// ROLES
export const JUDGE = 'judge';
export const PLAYER = 'player';

// ROUND STATES
export const JUDGE_SELECTING = 'judge-selecting';
export const JUDGE_WAITING = 'judge-waiting';
export const PLAYER_SELECTING = 'player-selecting';
export const PLAYER_WAITING = 'player-waiting';
export const VIEWING_WINNER = 'viewing-winner';
export const ELIMINATION_VOTING = 'elimination-voting';

// Happy Ending: id of the server's synthetic "Make a Haiku." prompt (server/src/constants.ts).
export const HAIKU_CARD_ID = -999;

// Approved player cards. Not in CARD_PACKS: its size changes, so the picker fetches a live count.
export const COMMUNITY_PACK = 'Community';

// What the server marks cards from a player-made deck with (server/src/services/deckService.ts).
export const CUSTOM_DECK = 'Custom';

// Card packs a party can deal, in the server's order (server/src/utils/gameConfig.ts ADD_ON_PACKS).
// Base is always dealt. Counts are the cards each pack adds; prompts include Pick 2 and Pick 3.
export const CARD_PACKS: { id: string; name: string; answers: number; prompts: number }[] = [
	{ id: 'Base', name: 'Base game', answers: 458, prompts: 90 },
	{ id: 'CAHe1', name: 'First Expansion', answers: 80, prompts: 20 },
	{ id: 'CAHe2', name: 'Second Expansion', answers: 75, prompts: 25 },
	{ id: 'CAHe3', name: 'Third Expansion', answers: 75, prompts: 25 },
	{ id: 'CAHgrognards', name: 'Grognards (tabletop gaming)', answers: 86, prompts: 23 },
	{ id: 'CAHweeaboo', name: 'Weeaboo (anime)', answers: 86, prompts: 22 },
	{ id: 'CAHxmas', name: 'Holiday Pack', answers: 23, prompts: 7 },
	{ id: 'NSFH', name: 'Not Safe For Humanity', answers: 99, prompts: 32 },
	{ id: 'NEIndy', name: 'NEIndy', answers: 30, prompts: 16 },
	{ id: 'Image1', name: 'Image1', answers: 35, prompts: 15 },
];
