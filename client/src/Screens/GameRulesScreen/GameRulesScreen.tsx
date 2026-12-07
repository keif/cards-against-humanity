import React from 'react';
import DocumentationLayout from '../../components/DocumentationLayout/DocumentationLayout';
import { DEFAULT_GAME_CONFIG } from '@/types';
import { HOUSE_RULES, WINNER_MODES } from '@/utils/gameConfig';

const { winningScore, handSize, roundTimer } = DEFAULT_GAME_CONFIG;

const RuleList: React.FC<{ rules: { label: string; description: string }[] }> = ({ rules }) => (
	<ul className="list-disc pl-6 mb-6 space-y-2 text-lg">
		{rules.map(({ label, description }) => (
			<li key={label}><strong>{label}:</strong> {description}</li>
		))}
	</ul>
);

const GameRulesScreen: React.FC = () => {
	return (
		<DocumentationLayout title="Game Rules">
			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Official Rules</h2>
				<p className="text-lg leading-relaxed mb-4">
					These rules are based on{' '}
					<a
						href="https://www.cardsagainsthumanity.com/"
						target="_blank"
						rel="noopener noreferrer"
						className="text-brand-blue hover:underline"
					>
						Cards Against Humanity
					</a>, a simple game with simple rules. Here's everything you need to know to play like a pro (or at least not embarrass yourself).
				</p>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Setup</h2>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li><strong>Players:</strong> At least 3, and best with 4–8</li>
					<li><strong>Winning score:</strong> First player to {winningScore} Awesome Points wins</li>
					<li><strong>Starting hand:</strong> Each player begins with {handSize} answer cards</li>
				</ul>
				<p className="text-lg leading-relaxed mb-4">
					Those are the defaults. Your party can change them in the <a href="#settings" className="text-brand-blue hover:underline">game settings</a>.
				</p>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">The Cards</h2>

				<div className="bg-pink text-ink p-6 rounded-lg mb-6">
					<h3 className="text-2xl font-semibold mb-3">Prompt Cards</h3>
					<p className="text-lg leading-relaxed">
						Prompt cards are pink. They contain questions or fill-in-the-blank statements. The Card Czar reads these aloud each round. Some prompt cards require multiple answer cards to complete (indicated by the number of blank spaces).
					</p>
				</div>

				<div className="bg-paper text-ink border-2 border-ink p-6 rounded-lg mb-6">
					<h3 className="text-2xl font-semibold mb-3">Answer Cards</h3>
					<p className="text-lg leading-relaxed">
						Answer cards are cream. They contain words, phrases, or concepts that players use to answer the prompt card. These range from silly to deeply inappropriate. Choose wisely (or not).
					</p>
				</div>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">How to Play</h2>

				<div className="mb-6">
					<h3 className="text-2xl font-semibold mb-3">Round Structure</h3>
					<ol className="list-decimal pl-6 space-y-4 text-lg">
						<li>
							<strong>Card Czar draws a prompt card</strong><br />
							<span className="text-base">The Card Czar reads the question or fill-in-the-blank statement aloud to the group.</span>
						</li>
						<li>
							<strong>Players select their answers</strong><br />
							<span className="text-base">All other players choose one answer card from their hand that best (or worst) completes the prompt card. Click your chosen card to submit it.</span>
						</li>
						<li>
							<strong>Card Czar reviews submissions</strong><br />
							<span className="text-base">Once all players have submitted, the Card Czar sees all answers shuffled together (anonymous). The Czar reads each combination aloud and picks the funniest one.</span>
						</li>
						<li>
							<strong>Winner gets an Awesome Point</strong><br />
							<span className="text-base">The player who submitted the winning answer card earns 1 Awesome Point.</span>
						</li>
						<li>
							<strong>Cards are replenished</strong><br />
							<span className="text-base">All players (except the Card Czar) draw back up to a full hand.</span>
						</li>
						<li>
							<strong>Next round begins</strong><br />
							<span className="text-base">The Card Czar role rotates to the next player, and a new prompt card is drawn.</span>
						</li>
					</ol>
				</div>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Special Rules</h2>

				<h3 className="text-2xl font-semibold mb-3">Pick 2 or Pick 3</h3>
				<p className="text-lg leading-relaxed mb-6">
					Some prompt cards require players to submit 2 or 3 answer cards to fill in multiple blanks. When you see "Pick 2" or "Pick 3" on a prompt card, select that many answer cards from your hand. The order matters—arrange them to create the funniest combination!
				</p>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Winning the Game</h2>
				<p className="text-lg leading-relaxed mb-4">
					The first player to reach the winning score ({winningScore} Awesome Points unless your party changed it) wins. Celebrate their victory, then immediately question their morality and life choices.
				</p>
				<p className="text-lg leading-relaxed mb-4">
					If players are tied for the top score when the game ends, they share the win.
				</p>
			</section>

			<section id="settings" className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Game Settings</h2>
				<p className="text-lg leading-relaxed mb-4">
					The first person into a new party can change these with "Set house rules". They lock once that person joins.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li><strong>Winning score:</strong> 1 to 50 points (default {winningScore})</li>
					<li><strong>Hand size:</strong> 5 to 20 cards (default {handSize})</li>
					<li><strong>Round timer:</strong> 30 seconds to 2 minutes, or no timer (default {roundTimer} seconds). Players get this long to answer, then the judge or voters get the same again to decide.</li>
					<li><strong>Card packs:</strong> The base game is always in. Add expansions, themed packs, or Community cards written by players.</li>
				</ul>
			</section>

			<section id="house-rules" className="mb-8">
				<h2 className="text-3xl font-bold mb-4">House Rules</h2>
				<p className="text-lg leading-relaxed mb-4">
					Optional rules, chosen along with the game settings.
				</p>

				<h3 className="text-2xl font-semibold mb-3">How the Winner Is Picked</h3>
				<p className="text-lg leading-relaxed mb-4">Choose one:</p>
				<RuleList rules={WINNER_MODES} />
				<p className="text-lg leading-relaxed mb-6">
					If a vote is tied, it comes down to which answer was played first. In God is Dead that answer wins; in Survival of the Fittest it's the one voted out.
				</p>

				<h3 className="text-2xl font-semibold mb-3">Optional Extras</h3>
				<p className="text-lg leading-relaxed mb-4">All off by default. Mix and match:</p>
				<RuleList rules={HOUSE_RULES} />
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">When Someone Leaves or Stalls</h2>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li><strong>Time runs out on answers:</strong> The round goes on with whatever was played. If nobody played, it's skipped.</li>
					<li><strong>The judge leaves or runs out of time:</strong> The round is skipped, nobody scores, and the next player judges.</li>
					<li><strong>Time runs out on a vote:</strong> The votes already in decide it. If nobody voted, the round is skipped.</li>
					<li><strong>In the final haiku round:</strong> There's no next round to skip to, so the game ends.</li>
				</ul>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Removing a Player</h2>
				<p className="text-lg leading-relaxed mb-4">
					The host is the first person who joined. If they leave, the next person who joined takes over. The host can remove a player from the lobby or the scoreboard until the game is over.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li>A removed player can't rejoin that party from the same browser</li>
					<li>Their answer and votes are taken out of the current round. If they were the judge, the round is skipped.</li>
					<li>If fewer than 3 players are left, everyone goes back to the lobby with their scores saved. A final haiku round plays out instead.</li>
				</ul>
			</section>

			<section className="mb-8 bg-brand-gray-light p-6 rounded-lg">
				<h2 className="text-2xl font-bold mb-4">Etiquette & Fair Play</h2>
				<ul className="list-disc pl-6 space-y-2 text-lg">
					<li>The Card Czar's decision is final (even if they're clearly wrong)</li>
					<li>Don't reveal which card is yours until after judging</li>
					<li>Don't take it personally if your card doesn't win—humor is subjective</li>
					<li>Don't be that person who argues with the Card Czar for 5 minutes</li>
					<li>Play within your group's comfort level—not every card is appropriate for every audience</li>
				</ul>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Questions?</h2>
				<p className="text-lg leading-relaxed">
					If you're still confused (or need to settle a dispute), check the{' '}
					<a
						href="https://www.cardsagainsthumanity.com/"
						target="_blank"
						rel="noopener noreferrer"
						className="text-brand-blue hover:underline"
					>
						official Cards Against Humanity website
					</a>{' '}
					or just make up a rule that sounds right. That's what everyone else does.
				</p>
			</section>
		</DocumentationLayout>
	);
};

export default GameRulesScreen;
