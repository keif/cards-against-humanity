import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { leaveParty, onServerError } from '@/api';

// Follows a turn-based game for as long as its screen is open. watch must be the same function on
// every render (watchEights, watchFish).
export const useTurnGame = <State>(partyCode: string, watch: (partyCode: string, cb: (state: State | null) => void) => () => void) => {
	const navigate = useNavigate();
	const [state, setState] = useState<State | null>(null);
	const [refusal, setRefusal] = useState<string | null>(null); // why the last action didn't happen

	useEffect(() => {
		const stopWatching = watch(partyCode, next => {
			// No round for this player: the lobby knows why, and sends them to the right game.
			if (!next) return navigate(`/join/${partyCode}`, { replace: true });
			setRefusal(null);
			setState(next);
		});
		const stopErrors = onServerError(setRefusal);
		return () => {
			stopWatching();
			stopErrors();
			leaveParty(partyCode);
		};
	}, [partyCode, navigate, watch]);

	return { state, refusal, setRefusal };
};
