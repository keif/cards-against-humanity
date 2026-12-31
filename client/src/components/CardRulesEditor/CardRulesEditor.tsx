import { ReactNode, useState } from 'react';
import { RANKS, rankPlural } from '@/components/PlayingCard/PlayingCard';
import { CardRules, DEFAULT_CARD_RULES, Power } from '@/types';
import { ranksWith } from '@/utils/cardRules';

// One box per rank a power can go on. The server has the same limits (POWER_LIMITS in
// server/src/games/crazyEights/rules.ts).
const BOXES: { power: Power; labels: string[] }[] = [
	{ power: 'wild', labels: ['Wild card', 'Second wild card'] },
	{ power: 'skip', labels: ['Skip card', 'Second skip card'] },
	{ power: 'reverse', labels: ['Reverse card', 'Second reverse card'] },
	{ power: 'drawTwo', labels: ['Draw-two card'] },
];

const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);

const Choice = ({ label, value, onChange, children }: { label: string; value: string | number; onChange: (value: string) => void; children: ReactNode }) => (
	<label className="flex flex-col justify-end gap-1 text-sm font-bold">
		{label}
		<select value={value} onChange={event => onChange(event.target.value)} className="w-full min-h-[48px] px-3 border-2 border-table-line rounded-lg bg-paper text-ink text-base">
			{children}
		</select>
	</label>
);

/** Where the first player to join changes what the cards do in Crazy Eights. */
const CardRulesEditor = ({ rules, onChange }: { rules: CardRules; onChange: (rules: CardRules) => void }) => {
	// Which box holds which rank, so a choice stays where it was made ('' for none).
	const boxesFor = (from: CardRules) => BOXES.map(({ power, labels }) => labels.map((_, i) => ranksWith(from, power)[i] ?? ''));
	const [boxes, setBoxes] = useState(() => boxesFor(rules));

	const setRank = (row: number, column: number, rank: string) => {
		const next = boxes.map((ranks, r) => ranks.map((old, c) => r === row && c === column ? rank : old));
		setBoxes(next);
		onChange({ ...rules, powers: Object.fromEntries(next.flatMap((ranks, r) => ranks.filter(Boolean).map(chosen => [chosen, BOXES[r].power]))) });
	};
	const reset = () => {
		setBoxes(boxesFor(DEFAULT_CARD_RULES));
		onChange(DEFAULT_CARD_RULES);
	};

	return (
		<details className="text-left text-paper">
			<summary className="min-h-[48px] px-4 py-3 border-2 border-table-line rounded-lg font-bold cursor-pointer hover:border-muted">Change the rules (optional)</summary>
			<div className="grid grid-cols-2 gap-3 pt-4">
				{BOXES.flatMap(({ labels }, row) => labels.map((label, column) => (
					<Choice key={label} label={label} value={boxes[row][column]} onChange={rank => setRank(row, column, rank)}>
						<option value="">None</option>
						{RANKS.map(rank => (
							<option key={rank} value={rank} disabled={rank !== boxes[row][column] && boxes.flat().includes(rank)}>{capitalized(rankPlural(rank))}</option>
						))}
					</Choice>
				)))}
				<Choice label="Most draws a turn" value={rules.maxDraws} onChange={value => onChange({ ...rules, maxDraws: Number(value) })}>
					{[1, 2, 3, 4, 5].map(count => <option key={count}>{count}</option>)}
				</Choice>
				<div className="col-span-2">
					<Choice label="Cards dealt" value={rules.handSize ?? ''} onChange={value => onChange({ ...rules, handSize: Number(value) || undefined })}>
						<option value="">5, or 7 with two players</option>
						<option value="3">3</option>
						<option value="5">5</option>
						<option value="7">7 (5 players at most)</option>
					</Choice>
				</div>
				<div className="col-span-2">
					<Choice label="Play to" value={rules.playTo} onChange={value => onChange({ ...rules, playTo: Number(value) })}>
						<option value="1">One round</option>
						{[50, 100, 200].map(points => <option key={points} value={points}>{points} points</option>)}
					</Choice>
				</div>
			</div>
			<button type="button" onClick={reset} className="min-h-[48px] p-0 border-0 bg-transparent text-muted font-bold underline underline-offset-4 cursor-pointer hover:text-paper">
				Back to the usual rules
			</button>
		</details>
	);
};

export default CardRulesEditor;
