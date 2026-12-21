import React, { useEffect, useState } from 'react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createParty, getDeck, reportDeck } from '@/api';
import Button from '@/components/Button/Button';
import Card, { A, Q } from '@/components/Card/Card';
import { DeckPage, field, ghostButton, LinkField, Notice } from '@/components/DeckPage/DeckPage';
import { CUSTOM_DECK } from '@/constants/constants';
import { Deck, DECK_REPORT_REASONS, DeckReportReason, PartyDeck } from '@/types';
import { trackEvent } from '@/utils/analytics';
import {
	cardHtml, countOf, MAX_REPORT_DETAILS_LENGTH, MIN_DECK_ANSWERS, MIN_DECK_PROMPTS, numAnswers, playsAlone, readDeckKey
} from '@/utils/deck';

const ReportForm = ({ deckID }: { deckID: string }) => {
	const [reason, setReason] = useState<DeckReportReason | ''>('');
	const [details, setDetails] = useState('');
	const [sending, setSending] = useState(false);
	const [sent, setSent] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const handleSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!reason) {
			setError('Choose a reason for the report.');
			return;
		}
		setSending(true);
		setError(null);
		try {
			await reportDeck(deckID, reason, details);
			setSent(true);
		} catch (err) {
			setError((err as Error).message);
		} finally {
			setSending(false);
		}
	};

	if (sent) return <Notice kind="success">Report sent. A moderator will look at this deck.</Notice>;
	return (
		<form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
			<p className="m-0 text-sm text-muted">Only moderators see reports. Yours carries no name.</p>
			<div>
				<label htmlFor="report-reason" className="block mb-1 font-bold">What's wrong with it?</label>
				<select id="report-reason" value={reason} onChange={event => { setReason(event.target.value as DeckReportReason); setError(null); }} className={field}>
					<option value="" disabled>Choose a reason</option>
					{Object.entries(DECK_REPORT_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
				</select>
			</div>
			<div>
				<label htmlFor="report-details" className="block mb-1 font-bold">Which card, or anything else we should know (optional)</label>
				<textarea id="report-details" value={details} onChange={event => setDetails(event.target.value)} maxLength={MAX_REPORT_DETAILS_LENGTH} rows={3} className={field} />
			</div>
			{error && <Notice kind="error">{error}</Notice>}
			<button type="submit" disabled={sending} className={`${ghostButton} self-start`}>{sending ? 'Sending…' : 'Send report'}</button>
		</form>
	);
};

const CardList = ({ heading, cards }: { heading: string; cards: string[] }) => (
	<div className="min-w-0">
		<h3 className="m-0 mb-2 font-bold text-base">{heading}</h3>
		<ul className="list-none m-0 p-0 space-y-1.5">
			{cards.map(text => <li key={text} className="break-words">{text}</li>)}
		</ul>
	</div>
);

const DeckView = ({ deck }: { deck: Deck }) => {
	const navigate = useNavigate();
	const canPlayAlone = playsAlone(deck.prompts.length, deck.answers.length);
	const [only, setOnly] = useState(canPlayAlone);
	const [starting, setStarting] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const [reporting, setReporting] = useState(false);

	const handleStart = async () => {
		setStarting(true);
		setStartError(null);
		try {
			const partyCode = await createParty();
			trackEvent('party_created');
			// The lobby sends the deck along when its first player joins.
			const partyDeck: PartyDeck = { id: deck.id, title: deck.title, only };
			navigate(`/join/${encodeURIComponent(partyCode)}`, { state: { deck: partyDeck } });
		} catch {
			setStartError('Couldn\'t start a party. Check your connection and try again.');
			setStarting(false);
		}
	};

	const modes = [
		{ value: true, label: 'Only this deck', note: canPlayAlone ? 'Nothing but these cards.' : `Needs ${MIN_DECK_PROMPTS} prompts and ${MIN_DECK_ANSWERS} answers.` },
		{ value: false, label: 'Mix with the base game', note: 'These cards, shuffled in with the usual ones.' },
	];

	return (
		<DeckPage title={deck.title}>
			<p className="m-0 mb-6 text-muted">
				{countOf(deck.prompts.length, 'prompt')} and {countOf(deck.answers.length, 'answer')}, made by a player. Not reviewed by us.
			</p>

			<DndProvider backend={HTML5Backend}>
				<div aria-label="Sample cards" role="group" className="mb-8 flex flex-wrap items-start gap-4">
					{deck.prompts.slice(0, 2).map(text => (
						<Card key={text} cardType={Q} text={cardHtml(text)} numAnswers={numAnswers(text)} expansion={CUSTOM_DECK} />
					))}
					{deck.answers.slice(0, 4).map(text => (
						<Card key={text} cardType={A} text={cardHtml(text)} expansion={CUSTOM_DECK} disableDrag />
					))}
				</div>
			</DndProvider>

			<fieldset className="border-0 p-0 m-0 mb-5 grid gap-3 sm:grid-cols-2">
				<legend className="mb-2 p-0 font-bold">Which cards to deal</legend>
				{modes.map(mode => {
					const disabled = mode.value && !canPlayAlone;
					return (
						<label key={mode.label} className={`flex items-start gap-3 min-h-[48px] p-3 border-2 rounded-lg bg-table-raised ${only === mode.value ? 'border-pink' : 'border-table-line'} ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
							<input type="radio" name="deck-mode" checked={only === mode.value} disabled={disabled} onChange={() => setOnly(mode.value)} className="mt-0.5 w-5 h-5 shrink-0 accent-pink" />
							<span>
								<span className="block font-bold">{mode.label}</span>
								<span className="block text-sm text-muted">{mode.note}</span>
							</span>
						</label>
					);
				})}
			</fieldset>
			{startError && <div className="mb-4"><Notice kind="error">{startError}</Notice></div>}
			<Button onClick={handleStart} disabled={starting} text={starting ? 'Starting…' : 'Start a party with this deck'} />

			<div className="mt-10">
				<LinkField label="Play link" url={`${window.location.origin}/decks/${deck.id}`} copyLabel="Copy play link" hint="Anyone with this link can see the cards and start a party." />
			</div>

			<details className="mt-8 border-t border-table-line pt-4">
				<summary className="py-3 font-bold cursor-pointer">See all {countOf(deck.prompts.length + deck.answers.length, 'card')}</summary>
				<div className="mt-3 grid gap-8 sm:grid-cols-2">
					<CardList heading="Prompts" cards={deck.prompts.map(text => text.replaceAll('_', '____'))} />
					<CardList heading="Answers" cards={deck.answers} />
				</div>
			</details>

			<div className="mt-8 border-t border-table-line pt-6 flex flex-col items-start gap-5">
				<div className="flex flex-wrap gap-3">
					{readDeckKey(deck.id) && <Link to={`/decks/${deck.id}/edit`} className={ghostButton}>Edit this deck</Link>}
					<button type="button" aria-expanded={reporting} onClick={() => setReporting(open => !open)} className={ghostButton}>Report this deck</button>
				</div>
				{reporting && <div className="w-full"><ReportForm deckID={deck.id} /></div>}
			</div>
		</DeckPage>
	);
};

const DeckScreen = () => {
	const { deckID = '' } = useParams();
	const [deck, setDeck] = useState<Deck | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		setDeck(null);
		setError(null);
		getDeck(deckID)
			.then(loaded => { if (!cancelled) setDeck(loaded); })
			.catch((err: Error) => { if (!cancelled) setError(err.message); });
		return () => { cancelled = true; };
	}, [deckID]);

	if (error) {
		return (
			<DeckPage title="Custom deck">
				<div className="mb-6"><Notice kind="error">{error}</Notice></div>
				<Link to="/decks/new" className={ghostButton}>Make a deck</Link>
			</DeckPage>
		);
	}
	if (!deck) return <DeckPage title="Custom deck"><p role="status" className="m-0">Loading the deck…</p></DeckPage>;
	return <DeckView key={deck.id} deck={deck} />;
};

export default DeckScreen;
