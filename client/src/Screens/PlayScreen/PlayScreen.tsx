import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { createParty } from '@/api';
import Button from '@/components/Button/Button';
import { DeckPage, ghostButton, Notice } from '@/components/DeckPage/DeckPage';
import { CardRules } from '@/types';
import { trackEvent } from '@/utils/analytics';
import { describeRules, readGameLink } from '@/utils/cardRules';

const TITLE = 'A Crazy Eights game';

const Game = ({ rules }: { rules: CardRules }) => {
	const navigate = useNavigate();
	const [starting, setStarting] = useState(false);
	const [failed, setFailed] = useState(false);

	const start = async () => {
		setStarting(true);
		setFailed(false);
		try {
			const partyCode = await createParty();
			trackEvent('party_created');
			// The lobby sends the rules along when its first player joins.
			navigate(`/join/${encodeURIComponent(partyCode)}`, { state: { cardRules: rules } });
		} catch {
			setFailed(true);
			setStarting(false);
		}
	};

	return (
		<DeckPage title={rules.name ?? TITLE}>
			<p className="m-0 mb-6 text-muted">A kind of Crazy Eights, made by a player. Not reviewed by us.</p>
			<h2 className="m-0 mb-2 font-bold text-lg">Rules</h2>
			<ul className="m-0 mb-6 pl-5 list-disc space-y-1">
				<li>Match the top card's suit or rank. First out of cards wins the round.</li>
				{describeRules(rules).map(rule => <li key={rule}>{rule}</li>)}
			</ul>
			{failed && <div className="mb-4"><Notice kind="error">Couldn't start a party. Check your connection and try again.</Notice></div>}
			<Button onClick={start} disabled={starting} text={starting ? 'Starting…' : 'Start a party with this game'} />
			<p className="m-0 mt-3 text-sm text-muted">You can still change the rules before you join.</p>
		</DeckPage>
	);
};

/** What a game link opens. The link holds the game, so there's nothing to load. */
const PlayScreen = () => {
	const rules = readGameLink(useLocation().hash);
	if (rules) return <Game rules={rules} />;
	return (
		<DeckPage title={TITLE}>
			<div className="mb-6"><Notice kind="error">This link is incomplete or damaged. Ask whoever sent it to copy it again.</Notice></div>
			<Link to="/" className={ghostButton}>Start a new party</Link>
		</DeckPage>
	);
};

export default PlayScreen;
