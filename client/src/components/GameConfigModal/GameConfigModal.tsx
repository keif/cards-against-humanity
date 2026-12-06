import React, { useEffect, useState } from 'react';
import { GameConfig, DEFAULT_GAME_CONFIG } from '../../types';
import { getWinnerMode, setWinnerMode, WinnerMode } from '@/utils/gameConfig';
import { CARD_PACKS, COMMUNITY_PACK } from '@/constants/constants';
import { getCommunityPackCount } from '@/api';

interface GameConfigModalProps {
	isOpen: boolean;
	onClose: () => void;
	onSave: (config: GameConfig) => void;
	initialConfig?: GameConfig;
}

const GameConfigModal: React.FC<GameConfigModalProps> = ({
	isOpen,
	onClose,
	onSave,
	initialConfig = DEFAULT_GAME_CONFIG
}) => {
	const [config, setConfig] = useState<GameConfig>(() => setWinnerMode(initialConfig, getWinnerMode(initialConfig.enabledRules)));
	// Approved player cards change as moderators work, so the Community count is fetched live.
	// null while loading; 'error' if the count couldn't be loaded.
	const [community, setCommunity] = useState<{ answers: number; prompts: number } | 'error' | null>(null);

	useEffect(() => {
		if (!isOpen) return;
		let cancelled = false;
		getCommunityPackCount()
			.then(count => { if (!cancelled) setCommunity(count); })
			.catch(() => { if (!cancelled) setCommunity('error'); });
		return () => { cancelled = true; };
	}, [isOpen]);

	if (!isOpen) return null;

	const handleSave = () => {
		onSave(config);
		onClose();
	};

	const handleReset = () => {
		setConfig(DEFAULT_GAME_CONFIG);
	};

	const toggleRule = (ruleName: keyof GameConfig['enabledRules']) => {
		setConfig({
			...config,
			enabledRules: {
				...config.enabledRules,
				[ruleName]: !config.enabledRules[ruleName]
			}
		});
	};

	const updateWinningScore = (value: number) => {
		setConfig({ ...config, winningScore: Math.max(1, Math.min(50, value)) });
	};

	const updateHandSize = (value: number) => {
		setConfig({ ...config, handSize: Math.max(5, Math.min(20, value)) });
	};

	const updateRoundTimer = (value: number | null) => {
		setConfig({ ...config, roundTimer: value });
	};

	// Base is always dealt; add-ons keep the CARD_PACKS order so the server sees a stable list.
	const chosenPacks = new Set(config.packs ?? ['Base']);
	const togglePack = (pack: string) => {
		const next = new Set(chosenPacks);
		if (next.has(pack)) next.delete(pack); else next.add(pack);
		setConfig({ ...config, packs: [...CARD_PACKS.map(p => p.id), COMMUNITY_PACK].filter(id => id === 'Base' || next.has(id)) });
	};
	const communityCount = community && community !== 'error' ? community : { answers: 0, prompts: 0 };
	const communityTotal = communityCount.answers + communityCount.prompts;
	// Ticked whenever it's in the saved packs, so the box never hides a choice that will be sent.
	// It can't be newly ticked until there are cards to deal, but it can always be unticked.
	const communityOn = chosenPacks.has(COMMUNITY_PACK);
	const communityLocked = !communityOn && communityTotal === 0;
	const dealt = [...CARD_PACKS.filter(p => p.id === 'Base' || chosenPacks.has(p.id)), ...(communityOn ? [communityCount] : [])];
	const dealtAnswers = dealt.reduce((sum, p) => sum + p.answers, 0);
	const dealtPrompts = dealt.reduce((sum, p) => sum + p.prompts, 0);
	const communityNote = community === null ? 'Loading…' : community === 'error' ? "Couldn't load community cards" : communityTotal === 0 ? 'No approved cards yet' : `${communityTotal} cards`;

	// Only one of these can decide a round, so they're a single choice rather than checkboxes.
	const winnerModes: { mode: WinnerMode; label: string; description: string }[] = [
		{
			mode: 'czar',
			label: 'Card Czar picks',
			description: 'Standard play. The judge role rotates, and the judge picks the winning card.'
		},
		{
			mode: 'seriousBusiness',
			label: 'Serious Business',
			description: 'The judge ranks the top three cards: 3 points for first, 2 for second, 1 for third. Points pile up faster, so consider raising the Winning Score.'
		},
		{
			mode: 'godIsDead',
			label: 'God is Dead',
			description: 'Play with no Card Czar. Each player picks their favorite card. Most votes wins.'
		},
		{
			mode: 'survivalOfTheFittest',
			label: 'Survival of the Fittest',
			description: 'Players eliminate one white card at a time. The last card standing wins.'
		}
	];
	const winnerMode = getWinnerMode(config.enabledRules);

	const houseRules = [
		{
			name: 'rebootingTheUniverse' as const,
			label: 'Rebooting the Universe',
			description: 'At any time, players may trade in a point to return their entire hand and draw a new one.'
		},
		{
			name: 'packingHeat' as const,
			label: 'Packing Heat',
			description: 'Before playing a multi-choice card (Pick 2, Pick 3, etc.), all players (except the Card Czar, duh) draw an extra card for more options.'
		},
		{
			name: 'happyEnding' as const,
			label: 'Happy Ending',
			description: 'To finish the game, play the "Make a Haiku" black card. The haiku doesn\'t need 5-7-5 format but should be read dramatically!'
		},
		{
			name: 'neverHaveIEver' as const,
			label: 'Never Have I Ever',
			description: 'At any time, players may discard cards they don\'t understand, but must confess their ignorance.'
		}
	];

	return (
		<div className="fixed inset-0 bg-ink/70 flex items-center justify-center z-50 p-4">
			<div className="bg-paper text-ink rounded-lg shadow-card max-w-2xl w-full max-h-[90dvh] overflow-y-auto">
				<div className="sticky top-0 bg-paper border-b-2 border-paper-shade px-6 py-4 flex items-center justify-between">
					<h2 className="font-display-tight text-[32px] leading-none m-0">Game Configuration</h2>
					<button
						onClick={onClose}
						className="text-ink-muted hover:text-ink text-2xl leading-none w-11 h-11"
						aria-label="Close"
					>
						×
					</button>
				</div>

				<div className="px-6 py-4">
					{/* Basic Settings */}
					<section className="mb-6">
						<h3 className="font-display font-bold text-[22px] mb-4">Basic Settings</h3>

						<div className="space-y-4">
							<div>
								<label htmlFor="config-winning-score" className="block text-sm font-bold mb-2">
									Winning Score (points needed to win)
								</label>
								<div className="flex items-center gap-4">
									<input
										id="config-winning-score"
										type="range"
										min="1"
										max="50"
										value={config.winningScore}
										onChange={(e) => updateWinningScore(parseInt(e.target.value))}
										className="flex-1 accent-pink"
									/>
									<span className="font-mono font-bold text-lg w-12 text-center">{config.winningScore}</span>
								</div>
							</div>

							<div>
								<label htmlFor="config-hand-size" className="block text-sm font-bold mb-2">
									Hand Size (cards per player)
								</label>
								<div className="flex items-center gap-4">
									<input
										id="config-hand-size"
										type="range"
										min="5"
										max="20"
										value={config.handSize}
										onChange={(e) => updateHandSize(parseInt(e.target.value))}
										className="flex-1 accent-pink"
									/>
									<span className="font-mono font-bold text-lg w-12 text-center">{config.handSize}</span>
								</div>
							</div>

							<div>
								<label htmlFor="config-round-timer" className="block text-sm font-bold mb-2">
									Round Timer
								</label>
								<div className="flex items-center gap-4">
									<select
										id="config-round-timer"
										value={config.roundTimer === null ? 'none' : config.roundTimer ?? 60}
										onChange={(e) => updateRoundTimer(e.target.value === 'none' ? null : parseInt(e.target.value))}
										className="flex-1 border-2 border-paper-shade bg-white rounded-lg px-3 min-h-[44px]"
									>
										<option value="none">No Timer</option>
										<option value="30">30 seconds</option>
										<option value="60">60 seconds</option>
										<option value="90">90 seconds</option>
										<option value="120">2 minutes</option>
									</select>
								</div>
							</div>
						</div>
					</section>

					{/* Card Packs */}
					<section className="mb-6">
						<h3 className="font-display font-bold text-[22px] mb-1">Card Packs</h3>
						<p className="text-sm text-ink-muted mb-4" aria-live="polite">
							The base game is always in. Dealing {dealtAnswers} answers and {dealtPrompts} prompts.
						</p>
						<div role="group" aria-label="Card packs" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{CARD_PACKS.map((pack) => {
								const isBase = pack.id === 'Base';
								const checked = isBase || chosenPacks.has(pack.id);
								return (
									<label
										key={pack.id}
										className={`flex items-center gap-3 border-2 rounded-lg px-3 min-h-[52px] transition-colors ${checked ? 'border-pink' : 'border-paper-shade hover:border-ink-muted'} ${isBase ? 'cursor-default' : 'cursor-pointer'}`}
									>
										<input
											type="checkbox"
											checked={checked}
											disabled={isBase}
											onChange={() => togglePack(pack.id)}
											className="w-5 h-5 accent-pink shrink-0"
										/>
										<span className="flex-1 min-w-0 font-bold leading-tight">{pack.name}</span>
										<span className="font-mono text-xs text-ink-muted shrink-0">{pack.answers + pack.prompts} cards</span>
									</label>
								);
							})}
							<label
								className={`flex items-center gap-3 border-2 rounded-lg px-3 min-h-[52px] transition-colors ${communityOn ? 'border-pink' : 'border-paper-shade'} ${communityLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-ink-muted'}`}
							>
								<input
									type="checkbox"
									checked={communityOn}
									disabled={communityLocked}
									onChange={() => togglePack(COMMUNITY_PACK)}
									className="w-5 h-5 accent-pink shrink-0"
								/>
								<span className="flex-1 min-w-0 font-bold leading-tight">Community</span>
								<span className="font-mono text-xs text-ink-muted shrink-0">{communityNote}</span>
							</label>
						</div>
					</section>

					{/* House Rules */}
					<section className="mb-6">
						<h3 className="font-display font-bold text-[22px] mb-4">House Rules</h3>
						<p className="text-sm text-ink-muted mb-4">
							Enable optional rules to customize your game experience. These are based on the official Cards Against Humanity house rules.
						</p>

						<fieldset className="mb-6 border-0 p-0 m-0">
							<legend className="font-bold mb-3">How the winner is picked</legend>
							<div className="space-y-3">
								{winnerModes.map((option) => (
									<label
										key={option.mode}
										className={`flex items-start gap-3 cursor-pointer border-2 rounded-lg p-4 transition-colors ${winnerMode === option.mode ? 'border-pink' : 'border-paper-shade hover:border-ink-muted'}`}
									>
										<input
											type="radio"
											name="winnerMode"
											value={option.mode}
											checked={winnerMode === option.mode}
											onChange={() => setConfig(setWinnerMode(config, option.mode))}
											className="mt-1 w-5 h-5 cursor-pointer accent-pink"
										/>
										<div className="flex-1">
											<div className="font-bold">{option.label}</div>
											<div className="text-sm text-ink-muted mt-1">{option.description}</div>
										</div>
									</label>
								))}
							</div>
						</fieldset>

						<div className="space-y-3">
							{houseRules.map((rule) => (
								<div
									key={rule.name}
									className="border-2 border-paper-shade rounded-lg p-4 hover:border-ink-muted transition-colors"
								>
									<label className="flex items-start gap-3 cursor-pointer">
										<input
											type="checkbox"
											checked={config.enabledRules[rule.name]}
											onChange={() => toggleRule(rule.name)}
											className="mt-1 w-5 h-5 cursor-pointer accent-pink"
										/>
										<div className="flex-1">
											<div className="font-bold">{rule.label}</div>
											<div className="text-sm text-ink-muted mt-1">{rule.description}</div>
										</div>
									</label>
								</div>
							))}
						</div>
					</section>
				</div>

				{/* Footer */}
				{/* On phones the three buttons don't fit one row: Reset sits above, Cancel and Save share the row below. */}
				<div className="sticky bottom-0 bg-paper border-t-2 border-paper-shade px-6 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
					<button
						onClick={handleReset}
						className="px-4 min-h-[44px] text-ink-muted hover:text-ink font-bold underline underline-offset-4"
					>
						Reset to Defaults
					</button>
					<div className="flex gap-3">
						<button
							onClick={onClose}
							className="px-4 sm:px-6 min-h-[48px] border-2 border-ink rounded-lg hover:bg-paper-shade font-bold"
						>
							Cancel
						</button>
						<button
							onClick={handleSave}
							className="flex-1 sm:flex-none px-4 sm:px-6 min-h-[48px] bg-pink text-ink rounded-lg shadow-press hover:bg-pink-hover active:translate-y-0.5 active:shadow-none font-bold"
						>
							Save Configuration
						</button>
					</div>
				</div>
			</div>
		</div>
	);
};

export default GameConfigModal;
