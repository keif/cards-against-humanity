import { ReactNode, useCallback, useState } from 'react';
import { removePlayer, restartGame } from '@/api';
import Button from '@/components/Button/Button';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import HeaderMenu from '@/components/HeaderMenu/HeaderMenu';
import Scoreboard from '@/components/Scoreboard/Scoreboard';
import { Table } from '@/components/Table/Table';
import { useCountdown } from '@/utils/useCountdown';

// The parts that every turn-based game's screen shares (Crazy Eights, Go Fish).

const secondary = 'inline-flex items-center justify-center gap-2 min-h-[52px] px-4 font-bold text-[17px] rounded-lg cursor-pointer transition-transform duration-100 active:translate-y-0.5 disabled:opacity-45 disabled:cursor-not-allowed disabled:active:translate-y-0';
export const paperButton = `${secondary} bg-paper text-ink border-0 hover:bg-paper-shade`;
export const ghostButton = `${secondary} bg-transparent text-paper border-2 border-table-line hover:border-muted`;

type SetRefusal = (message: string | null) => void;

const Notice = ({ label, tone, role, children }: { label: string; tone: string; role: 'alert' | 'status'; children: string }) => (
	<p role={role} className="m-0 px-4 pt-3 flex items-start justify-center gap-2 text-paper">
		<span className={`shrink-0 font-mono font-bold text-xs text-ink px-1.5 py-0.5 rounded-sm ${tone}`}>{label}</span>
		<span className="min-w-0 break-words">{children}</span>
	</p>
);

export const Notices = ({ notice, refusal }: { notice?: string; refusal: string | null }) => (
	<>
		{notice && <Notice label="HEADS UP" tone="bg-riso-yellow" role="status">{notice}</Notice>}
		{refusal && <Notice label="NOPE" tone="bg-error" role="alert">{refusal}</Notice>}
	</>
);

// What to do once the game is won.
export const PlayAgain = ({ partyCode, state, setRefusal }: { partyCode: string; state: { isHost: boolean; hostName: string | null }; setRefusal: SetRefusal }) => (
	<>
		<div className="flex flex-wrap justify-center gap-3">
			{state.isHost && <Button text="Play again" onClick={() => { setRefusal(null); restartGame(partyCode, setRefusal); }} />}
			{/* A full page load, not a route change: it closes this socket, so hosting passes on. */}
			<button type="button" onClick={() => window.location.assign('/')} className={ghostButton}>Back to home</button>
		</div>
		{!state.isHost && state.hostName && <p role="status" className="m-0 mt-4">Waiting for {state.hostName} to start another game.</p>}
	</>
);

interface TurnGameTableProps {
	partyCode: string;
	title: string;
	state: { me: number; timeLeft: number; isHost: boolean };
	scores: { pID: number; name: string; score: number }[];
	gameOver: boolean;
	removeMessage: string; // what removing someone does to the game
	setRefusal: SetRefusal;
	children: ReactNode;
}

// The table a game is played on: header, scores, removing a player, and the party code.
export const TurnGameTable = ({ partyCode, title, state, scores, gameOver, removeMessage, setRefusal, children }: TurnGameTableProps) => {
	const [scoreboardOpen, setScoreboardOpen] = useState(false);
	const [removingID, setRemovingID] = useState<number | null>(null); // who the host is being asked to confirm
	const closeRemoveDialog = useCallback(() => setRemovingID(null), []);
	const timeLeft = useCountdown(state);
	const mine = scores.find(player => player.pID === state.me);

	// Not once the game is over: taking out the winner would undo the result.
	const canRemove = state.isHost && !gameOver;
	const removing = canRemove ? scores.find(player => player.pID === removingID) : undefined;

	return (
		<Table>
			{removing && (
				<ConfirmDialog
					title={`Remove ${removing.name}?`}
					message={`They can't rejoin this party. ${removeMessage}`}
					confirmLabel="Remove them"
					onConfirm={() => { setRefusal(null); removePlayer(partyCode, removing.pID, setRefusal); closeRemoveDialog(); }}
					onCancel={closeRemoveDialog}
				/>
			)}
			<div className="flex flex-col min-h-screen">
				<HeaderMenu
					text={title}
					timeLeft={timeLeft}
					playerName={mine?.name}
					playerScore={mine?.score}
					onScoreClick={() => setScoreboardOpen(!scoreboardOpen)}
				/>
				<Scoreboard
					playerScores={scores}
					currentPlayerName={mine?.name}
					isOpen={scoreboardOpen}
					onClose={() => setScoreboardOpen(false)}
					currentPlayerID={state.me}
					onRemove={canRemove ? setRemovingID : undefined}
				/>
				{children}
				<p className="m-0 py-3 text-center text-sm font-bold bg-table-raised">
					Party code <span className="font-mono tracking-[0.14em]">{partyCode}</span>
				</p>
			</div>
		</Table>
	);
};
