import React from 'react';

interface PlayerScore {
	name: string;
	score: number;
	pID: number;
}

interface ScoreboardProps {
	playerScores: PlayerScore[];
	currentPlayerName?: string;
	isOpen?: boolean;
	onClose?: () => void;
	currentPlayerID?: number;
	onRemove?: (pID: number) => void; // given only to the host
	removeRefusal?: string | null; // why the last removal didn't happen
}

const Scoreboard = ({ playerScores, currentPlayerName, isOpen = true, onClose, currentPlayerID, onRemove, removeRefusal }: ScoreboardProps) => {
	// Debug logging
	console.log('Scoreboard render - playerScores:', playerScores);
	console.log('Scoreboard render - currentPlayerName:', currentPlayerName);
	console.log('Scoreboard render - isOpen:', isOpen);

	// Don't render if not open in dropdown mode
	if (onClose && !isOpen) {
		return null;
	}

	const baseClasses = "bg-table-raised border border-table-line text-paper rounded-lg p-[15px] min-w-[200px] max-w-[300px] md:min-w-[150px] md:max-w-[250px] md:p-2.5";
	const dropdownClasses = onClose ? "fixed top-[70px] left-5 z-[1000] max-h-[calc(100dvh-90px)] overflow-y-auto m-0 shadow-card animate-slideDown md:m-0" : "m-2.5 md:m-[5px]";

	if (!playerScores || playerScores.length === 0) {
		// Show scoreboard with placeholder when no scores yet
		return (
			<div className={`${baseClasses} ${dropdownClasses}`}>
				{onClose && (
					<button
						className="absolute top-2 right-2 bg-transparent border-0 text-paper text-xl cursor-pointer w-7 h-7 flex items-center justify-center rounded transition-colors hover:bg-table-line p-0"
						onClick={onClose}
						aria-label="Close scoreboard"
					>
						✕
					</button>
				)}
				<h3 className="text-paper text-lg md:text-base font-bold m-0 mb-2.5 text-center border-b-2 border-table-line pb-2 font-display">
					Scores
				</h3>
				<div className="flex flex-col gap-1.5">
					<div className="flex justify-between items-center px-3 py-2 md:px-2.5 md:py-1.5 bg-table rounded-sm">
						<span className="text-paper flex-1 mx-2.5 text-sm md:text-[13px] opacity-50">
							Waiting for players...
						</span>
					</div>
				</div>
			</div>
		);
	}

	// Sort players by score (highest first)
	const sortedPlayers = [...playerScores].sort((a, b) => b.score - a.score);

	return (
		<div className={`${baseClasses} ${dropdownClasses}`}>
			{onClose && (
				<button
					className="absolute top-2 right-2 bg-transparent border-0 text-paper text-xl cursor-pointer w-7 h-7 flex items-center justify-center rounded transition-colors hover:bg-table-line p-0"
					onClick={onClose}
					aria-label="Close scoreboard"
				>
					✕
				</button>
			)}
			<h3 className="text-paper text-lg md:text-base font-bold m-0 mb-2.5 text-center border-b-2 border-table-line pb-2 font-display">
				Scores
			</h3>
			<div className="flex flex-col gap-1.5">
				{sortedPlayers.map((player, index) => (
					<div
						key={player.pID}
						className={`flex justify-between items-center px-3 py-2 md:px-2.5 md:py-1.5 bg-table rounded-sm transition-colors hover:bg-table-line ${
							player.name === currentPlayerName ? 'bg-table-line border border-riso-yellow' : ''
						}`}
					>
						<span className="text-riso-yellow font-mono font-bold text-base md:text-sm min-w-[25px]">
							{index + 1}
						</span>
						<span className="text-paper flex-1 min-w-0 break-words mx-2.5 text-sm md:text-[13px]">
							{player.name}
						</span>
						<span className="text-paper font-mono font-bold text-base md:text-sm min-w-[30px] text-right">
							{player.score}
						</span>
						{onRemove && currentPlayerID !== undefined && player.pID !== currentPlayerID && (
							<button
								type="button"
								onClick={() => onRemove(player.pID)}
								aria-label={`Remove ${player.name}`}
								className="shrink-0 ml-2.5 min-h-[48px] px-2 text-xs font-bold bg-transparent text-paper border-2 border-table-line rounded-lg cursor-pointer hover:border-muted"
							>
								Remove
							</button>
						)}
					</div>
				))}
			</div>
			{removeRefusal && <p className="mt-2.5 mb-0 text-paper text-sm" role="alert">{removeRefusal}</p>}
		</div>
	);
};

export default Scoreboard;
