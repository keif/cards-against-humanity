import React from 'react';
import DocumentationLayout from '../../components/DocumentationLayout/DocumentationLayout';
import { Link } from 'react-router-dom';
import { DEFAULT_GAME_CONFIG } from '@/types';

const HowToPlayScreen: React.FC = () => {
	return (
		<DocumentationLayout title="How to Play">
			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Getting Started</h2>
				<p className="text-lg leading-relaxed mb-4">
					This is a free online version based on{' '}
					<a
						href="https://www.cardsagainsthumanity.com/"
						target="_blank"
						rel="noopener noreferrer"
						className="text-brand-blue hover:underline"
					>
						Cards Against Humanity
					</a>, a party game for horrible people. Each round, one player reads out a prompt card, and everyone else plays their funniest answer card.
				</p>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Three Steps to Chaos</h2>

				<div className="bg-brand-gray-light p-6 rounded-lg mb-6">
					<div className="flex items-start mb-4">
						<div className="text-4xl mr-4">🎮</div>
						<div>
							<h3 className="text-2xl font-semibold mb-2">1. Start a Party</h3>
							<p className="text-lg leading-relaxed">
								Click "Start a party" on the home page. You'll get a unique party code instantly. Share this code with your friends so they can join your game.
							</p>
						</div>
					</div>
				</div>

				<div className="bg-brand-gray-light p-6 rounded-lg mb-6">
					<div className="flex items-start mb-4">
						<div className="text-4xl mr-4">👥</div>
						<div>
							<h3 className="text-2xl font-semibold mb-2">2. Share the Code</h3>
							<p className="text-lg leading-relaxed">
								Send your party code to friends via text, Discord, Slack, or carrier pigeon. They can join by entering the code on the home page and clicking "Join". You need at least 3 players to start.
							</p>
						</div>
					</div>
				</div>

				<div className="bg-brand-gray-light p-6 rounded-lg mb-6">
					<div className="flex items-start mb-4">
						<div className="text-4xl mr-4">😈</div>
						<div>
							<h3 className="text-2xl font-semibold mb-2">3. Judge the Worst Answers</h3>
							<p className="text-lg leading-relaxed">
								Each round, the Card Czar reads the prompt card and everyone else plays their funniest answer card. The Card Czar picks the winning answer. First to {DEFAULT_GAME_CONFIG.winningScore} points wins, unless your party changes the winning score.
							</p>
						</div>
					</div>
				</div>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Gameplay Basics</h2>

				<h3 className="text-2xl font-semibold mb-3">For Players</h3>
				<ul className="list-disc pl-6 mb-6 space-y-2 text-lg">
					<li>You'll start with {DEFAULT_GAME_CONFIG.handSize} answer cards in your hand, unless your party changes the hand size</li>
					<li>Each round, select the funniest card from your hand to answer the prompt card</li>
					<li>Wait for the Card Czar to choose the winning answer</li>
					<li>Your hand will automatically refill after each round</li>
				</ul>

				<h3 className="text-2xl font-semibold mb-3">For the Card Czar</h3>
				<ul className="list-disc pl-6 mb-6 space-y-2 text-lg">
					<li>Read the prompt card out loud (or in Discord voice chat)</li>
					<li>Wait for all players to submit their answers</li>
					<li>Review all submitted answers and pick the funniest one</li>
					<li>The winning player gets 1 Awesome Point</li>
					<li>The Card Czar role rotates to the next player</li>
				</ul>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Tips for Maximum Chaos</h2>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li><strong>Voice chat recommended:</strong> This game is way better with Discord, Zoom, or in-person play</li>
					<li><strong>Read cards dramatically:</strong> The delivery matters as much as the answer</li>
					<li><strong>Don't take it seriously:</strong> The most offensive answer usually wins</li>
					<li><strong>Custom cards:</strong> Submit your own cards to make the game even more personalized</li>
				</ul>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Playing Crazy Eights Instead</h2>
				<p className="text-lg leading-relaxed mb-4">
					Your party can play Crazy Eights with an ordinary 52-card deck. The first person to join picks the game in the lobby. It takes 2 to 8 players.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li>On your turn, play a card that matches the suit or rank of the card on the table</li>
					<li>An 8 can go on anything, and you choose the next suit</li>
					<li>You can draw up to 5 cards a turn. If you still can't play after that, pass</li>
					<li>You have 60 seconds a turn. If time runs out, you draw a card and your turn ends</li>
					<li>The first player out of cards scores what everyone else is holding: 50 for an 8, 10 for a face card, 1 for an ace, and face value for the rest</li>
					<li>If a round gets stuck, the lowest hand wins it</li>
					<li>First to 100 points wins</li>
				</ul>
				<h3 className="text-2xl font-bold mb-3">Make it your own</h3>
				<p className="text-lg leading-relaxed mb-4">
					Before joining, the first person can open "Change the rules" in the lobby. Everyone sees the rules there, and again under "Rules" during the game.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li><strong>Wild:</strong> goes on anything, and you choose the next suit. Pick up to two ranks, or none</li>
					<li><strong>Skip:</strong> the next player misses their turn. Up to two ranks</li>
					<li><strong>Reverse:</strong> play changes direction. With two players, you go again. Up to two ranks</li>
					<li><strong>Draw two:</strong> the next player draws two cards and misses their turn. One rank</li>
					<li>You can also change how many cards are dealt, how many you can draw in a turn, and the score to play to</li>
					<li>Left in someone's hand, a wild card is worth 50 points, and a skip, reverse or draw two is worth 20</li>
				</ul>
				<p className="text-lg leading-relaxed mb-4">
					You can name your game too, and copy a link to it. Whoever opens the link can start their own party with the same rules. The link holds the whole game, so nothing is saved here. If you change the rules, copy a new link.
				</p>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Playing Go Fish Instead</h2>
				<p className="text-lg leading-relaxed mb-4">
					Go Fish uses an ordinary 52-card deck too, and it's also picked in the lobby. It takes 2 to 6 players. Two players start with 7 cards each, and bigger groups start with 5.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					<li>On your turn, ask one player for a rank you're holding. If they have any, you get them all and ask again</li>
					<li>If they have none, you go fish: you draw a card. If it's the rank you asked for, you ask again. If not, your turn ends</li>
					<li>Cards are handed over for you, so nobody can fib</li>
					<li>All four of a rank make a book, which is laid down right away</li>
					<li>You see what was asked since your last turn. Anything older, you have to remember</li>
					<li>If your turn starts and you have no cards, you draw one. If the pond is empty, you're skipped</li>
					<li>You have 60 seconds for each ask. If time runs out, your turn ends</li>
					<li>The game ends when every card is in a book. Most books wins, and a tie is shared</li>
				</ul>
			</section>

			<section className="mb-8">
				<h2 className="text-3xl font-bold mb-4">Need More Info?</h2>
				<p className="text-lg leading-relaxed mb-4">
					Check out the <Link to="/game-rules" className="text-brand-blue hover:underline">full game rules</Link> for game settings, house rules and what happens when someone leaves, or <Link to="/submit-cards" className="text-brand-blue hover:underline">submit your own cards</Link> to customize your experience.
				</p>
			</section>

			<div className="bg-brand-yellow p-6 rounded-lg text-center">
				<p className="text-xl font-semibold mb-4">Ready to start?</p>
				<Link
					to="/"
					className="inline-flex items-center min-h-[52px] bg-pink text-ink px-8 rounded-lg shadow-press font-bold text-lg hover:bg-pink-hover active:translate-y-0.5 active:shadow-none transition-transform no-underline"
				>
					Start a party now
				</Link>
			</div>
		</DocumentationLayout>
	);
};

export default HowToPlayScreen;
