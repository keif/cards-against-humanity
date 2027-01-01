import React from 'react';
import { Link } from 'react-router-dom';
import DocumentationLayout from '../../components/DocumentationLayout/DocumentationLayout';

interface Change {
	date: string; // YYYY-MM-DD, the day it went live
	title: string;
	text: string;
	link?: { to: string; label: string };
}

// Newest first. Only changes players would notice; CHANGELOG.md has the rest.
const CHANGES: Change[] = [
	{
		date: '2026-12-31',
		title: 'Make up your own Crazy Eights',
		text: 'Choose which cards are wild, skip a player, reverse the order or make someone draw two. Give your version a name and copy its link, and anyone who opens it can start a party with your rules. Pick Crazy Eights in the lobby, then open "Change the rules".',
	},
	{
		date: '2026-12-29',
		title: 'Go Fish',
		text: 'For 2 to 6 players, with an ordinary 52-card deck. Pick it in the lobby.',
		link: { to: '/how-to-play', label: 'How to play' },
	},
	{
		date: '2026-12-24',
		title: 'Crazy Eights',
		text: 'The first game here that doesn\'t need a filthy mind. For 2 to 8 players.',
	},
	{
		date: '2026-12-23',
		title: 'Put the original game on a TV',
		text: 'Open the TV link from the lobby on a laptop or tablet connected to your TV. Everyone still plays from their phone. It doesn\'t work with Crazy Eights or Go Fish yet.',
	},
	{
		date: '2026-12-21',
		title: 'Make your own deck',
		text: 'Write your own prompts and answers, or upload them all at once from a CSV file, then share the deck by link.',
		link: { to: '/decks/new', label: 'Make a deck' },
	},
	{
		date: '2026-12-19',
		title: 'Games survive our updates',
		text: 'When we update the site in the middle of your game, it picks up where you left off.',
	},
];

const IDEAS = [
	'Your own words or art on the cards in Crazy Eights',
	'Saving your games, so you can change them later',
	'Go Fish with rules you can change',
	'A trick-taking game, such as Hearts',
];

// Dates have no time, so read them as UTC or they'd show the day before in the Americas.
const formatDate = (date: string) =>
	new Date(date).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

const WhatsNewScreen: React.FC = () => {
	return (
		<DocumentationLayout title="What's New">
			{CHANGES.map(({ date, title, text, link }) => (
				<article key={title} className="mb-8">
					<time dateTime={date} className="block text-sm text-brand-gray mb-1">{formatDate(date)}</time>
					<h2 className="text-3xl font-bold mb-2">{title}</h2>
					<p className="text-lg leading-relaxed mb-2">{text}</p>
					{link && (
						<p className="text-lg mb-4">
							<Link to={link.to} className="text-brand-blue hover:underline">{link.label}</Link>
						</p>
					)}
				</article>
			))}

			<section className="mt-12 pt-8 border-t-2 border-ink">
				<h2 className="text-3xl font-bold mb-4">Ideas we're considering</h2>
				<p className="text-lg leading-relaxed mb-4">
					None of these are promised, and they're in no particular order.
				</p>
				<ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
					{IDEAS.map(idea => <li key={idea}>{idea}</li>)}
				</ul>
				<p className="text-lg leading-relaxed mb-4">
					Want one of them, or something else?{' '}
					<a
						href="https://github.com/keif/cards-against-humanity/issues"
						target="_blank"
						rel="noopener noreferrer"
						className="text-brand-blue hover:underline"
					>
						Tell us on GitHub
					</a>
					. You'll need a GitHub account, and anyone can read what you post.
				</p>
			</section>
		</DocumentationLayout>
	);
};

export default WhatsNewScreen;
