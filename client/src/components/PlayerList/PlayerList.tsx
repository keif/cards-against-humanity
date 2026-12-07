import React, { useState } from 'react';

interface PlayerListProps {
	className: string;
	joined: boolean;
	onChange: (playerName: string) => void;
	onEnter?: () => void;
	players: string[];
	playerIDs?: number[]; // same order as players
	currentPlayerID?: number;
	onRemove?: (pID: number) => void; // given only to the host
}

const PlayerList = ({className, joined, onChange, players, playerIDs = [], currentPlayerID, onRemove}: PlayerListProps) => {
	const [playerName, setPlayerName] = useState("");

	const handleOnChange = (event: React.ChangeEvent<HTMLInputElement>) => {
		const userInput = event.target.value;
		setPlayerName(userInput);
		onChange(userInput);
	};

	return (
		<div className={className}>
			<ol className="flex flex-col m-0 min-w-[15rem]">
				{players.map((player, index) => (
					<li key={playerIDs[index] ?? index} className="text-xl font-bold mb-2 text-left text-paper">
						<div className="flex items-center justify-between gap-3">
							<span className="min-w-0 break-words">{player}</span>
							{onRemove && playerIDs[index] !== undefined && playerIDs[index] !== currentPlayerID && (
								<button
									type="button"
									onClick={() => onRemove(playerIDs[index])}
									aria-label={`Remove ${player}`}
									className="shrink-0 min-h-[48px] px-3 text-sm font-bold bg-transparent text-paper border-2 border-table-line rounded-lg cursor-pointer hover:border-muted"
								>
									Remove
								</button>
							)}
						</div>
					</li>
				))}
				{!joined &&
                    <li className="text-xl font-bold mb-2 text-left">
						<input
							type="text"
							className="w-full text-xl font-bold px-4 py-2 rounded-lg border-2 border-table-line bg-table text-paper focus:border-focus transition-colors placeholder:text-muted placeholder:font-normal hover:border-muted"
							placeholder="Enter Name Here"
							id="playerName"
							onChange={handleOnChange}
							value={playerName}
						/>
					</li>}
			</ol>
		</div>
	);
};

export default PlayerList;
