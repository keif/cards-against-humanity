import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { createDeck, deleteDeck, getDeck, updateDeck } from '@/api';
import Button from '@/components/Button/Button';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import { DeckPage, field, ghostButton, LinkField, Notice } from '@/components/DeckPage/DeckPage';
import { trackEvent } from '@/utils/analytics';
import {
	countCards, countOf, deckSeats, forgetDeckKey, MAX_DECK_CARDS, MAX_DECK_TITLE_LENGTH, MIN_DECK_ANSWERS,
	MIN_DECK_PROMPTS, playsAlone, readDeckKey, readDraft, rememberDeckKey, saveDraft
} from '@/utils/deck';
import { MAX_CSV_BYTES, parseDeckCsv } from '@/utils/deckCsv';

type Message = { kind: 'error' | 'warning' | 'success'; text: string };

const MAX_ROWS_NAMED = 10;
const skippedNote = (rows: number[]): string => {
	if (rows.length === 0) return '';
	const more = rows.length - MAX_ROWS_NAMED;
	return ` Skipped ${countOf(rows.length, 'row')}: ${rows.slice(0, MAX_ROWS_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
};

const addLines = (typed: string, lines: string[]): string => [typed.trimEnd(), ...lines].filter(Boolean).join('\n');

const readCsv = async (file: File): Promise<ReturnType<typeof parseDeckCsv>> => {
	if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return { error: 'That\'s a spreadsheet file. Save it as CSV first, then import that.' };
	if (file.size > MAX_CSV_BYTES) return { error: 'That file is too big. A deck file should be under 1 MB.' };
	try {
		return parseDeckCsv(await file.arrayBuffer());
	} catch {
		return { error: 'Couldn\'t read that file. Try again.' };
	}
};

const DeckEditor = ({ deckID }: { deckID?: string }) => {
	const navigate = useNavigate();
	const { hash, state } = useLocation();
	const editKey = deckID ? hash.slice(1) || readDeckKey(deckID) : null;

	const [draft] = useState(() => readDraft(deckID));
	const [title, setTitle] = useState(draft?.title ?? '');
	const [prompts, setPrompts] = useState(draft?.prompts ?? '');
	const [answers, setAnswers] = useState(draft?.answers ?? '');
	const [loading, setLoading] = useState(!!editKey);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [importing, setImporting] = useState(false);
	const [changed, setChanged] = useState(!!draft);
	const [imported, setImported] = useState<Message | null>(null);
	const [saved, setSaved] = useState<Message | null>(
		draft ? { kind: 'warning', text: 'Your unsaved changes are still here. Save to keep them.' }
		: state?.created ? { kind: 'success', text: 'Deck saved. Keep the edit link somewhere safe: it can\'t be recovered.' } : null
	);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	const [deleted, setDeleted] = useState(false);
	const closeDelete = useCallback(() => setConfirmingDelete(false), []);

	const canEdit = !!editKey;
	useEffect(() => {
		if (!deckID || !canEdit) return;
		let cancelled = false;
		getDeck(deckID)
			.then(deck => {
				if (cancelled || draft) return;
				setTitle(deck.title);
				setPrompts(deck.prompts.join('\n'));
				setAnswers(deck.answers.join('\n'));
			})
			.catch((error: Error) => { if (!cancelled) setLoadError(error.message); })
			.finally(() => { if (!cancelled) setLoading(false); });
		return () => { cancelled = true; };
	}, [deckID, canEdit, draft]);

	useEffect(() => {
		saveDraft(deckID, changed ? { title, prompts, answers } : null);
	}, [deckID, changed, title, prompts, answers]);

	// Closing the tab loses the draft too.
	useEffect(() => {
		if (!changed) return;
		const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	}, [changed]);

	const onType = (set: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		set(event.target.value);
		setChanged(true);
		setSaved(null);
	};

	const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
		const input = event.target;
		const file = input.files?.[0];
		if (!file) return;
		setImporting(true); // saving now would miss these cards
		const csv = await readCsv(file);
		setImporting(false);
		input.value = ''; // so choosing the same file again imports it again
		if ('error' in csv) {
			setImported({ kind: 'error', text: csv.error });
			return;
		}
		const found = csv.prompts.length + csv.answers.length > 0;
		if (found) {
			setPrompts(typed => addLines(typed, csv.prompts));
			setAnswers(typed => addLines(typed, csv.answers));
			setChanged(true);
			setSaved(null);
		}
		const added = found
			? `Added ${countOf(csv.prompts.length, 'prompt')} and ${countOf(csv.answers.length, 'answer')}.`
			: 'No cards found in that file.';
		setImported({ kind: found && csv.skipped.length === 0 ? 'success' : 'warning', text: added + skippedNote(csv.skipped) });
	};

	const handleSave = async (event: React.FormEvent) => {
		event.preventDefault();
		setBusy(true);
		setSaved(null);
		setImported(null);
		// Blank lines go too, so an error's line number matches the box.
		const deck = { title, prompts: prompts.split('\n'), answers: answers.split('\n') };
		try {
			if (deckID && editKey) {
				await updateDeck(deckID, editKey, deck);
				rememberDeckKey(deckID, editKey);
				setSaved({ kind: 'success', text: 'Changes saved. Games already running keep the old cards.' });
			} else {
				const created = await createDeck(deck);
				rememberDeckKey(created.id, created.editKey);
				trackEvent('deck_created');
				saveDraft(undefined, null);
				// The address becomes the edit link, so a reload can't lose the key.
				navigate(`/decks/${created.id}/edit#${created.editKey}`, { replace: true, state: { created: true } });
			}
			setChanged(false);
		} catch (error) {
			setSaved({ kind: 'error', text: (error as Error).message });
		} finally {
			setBusy(false);
		}
	};

	const handleDelete = async () => {
		if (!deckID || !editKey) return;
		closeDelete();
		setBusy(true);
		setSaved(null);
		try {
			await deleteDeck(deckID, editKey);
			forgetDeckKey(deckID);
			setChanged(false);
			setDeleted(true);
		} catch (error) {
			setSaved({ kind: 'error', text: (error as Error).message });
		} finally {
			setBusy(false);
		}
	};

	if (deleted) {
		return (
			<DeckPage title="Deck deleted">
				<p className="m-0 mb-6">Its links no longer work. Games already running keep their cards until they finish.</p>
				<Link to="/decks/new" className={ghostButton}>Make another deck</Link>
			</DeckPage>
		);
	}
	if (deckID && !editKey) {
		return (
			<DeckPage title="Edit a deck">
				<div className="mb-6">
					<Notice kind="error">This browser can't edit that deck. Open the edit link you got when you saved it.</Notice>
				</div>
				<Link to={`/decks/${deckID}`} className={ghostButton}>See the deck</Link>
			</DeckPage>
		);
	}
	if (loading) return <DeckPage title="Edit your deck"><p role="status" className="m-0">Loading the deck…</p></DeckPage>;
	if (loadError) {
		return (
			<DeckPage title="Edit your deck">
				<div className="mb-6"><Notice kind="error">{loadError}</Notice></div>
				<Link to="/decks/new" className={ghostButton}>Make a new deck</Link>
			</DeckPage>
		);
	}

	const promptCount = countCards(prompts, 'Q');
	const answerCount = countCards(answers, 'A');
	const total = promptCount + answerCount;

	return (
		<DeckPage title={deckID ? 'Edit your deck' : 'Make a deck'}>
			{!deckID && (
				<p className="m-0 mb-8 max-w-[60ch] text-muted">
					Write your own prompts and answers, then send the link to your friends. No account needed.
				</p>
			)}

			{deckID && editKey && (
				<section aria-label="Deck links" className="mb-8 p-4 md:p-6 bg-table-raised border border-table-line rounded-lg flex flex-col gap-5">
					<LinkField
						label="Play link"
						url={`${window.location.origin}/decks/${deckID}`}
						copyLabel="Copy play link"
						hint="Send this one. Anyone with it can see the cards and start a party."
					/>
					<LinkField
						label="Edit link"
						url={`${window.location.origin}/decks/${deckID}/edit#${editKey}`}
						copyLabel="Copy edit link"
						hint="Keep this one to yourself. Anyone with it can change or delete the deck."
					/>
					<Link to={`/decks/${deckID}`} className={`${ghostButton} self-start`}>See the deck page</Link>
				</section>
			)}

			<form onSubmit={handleSave} noValidate>
				<fieldset disabled={busy} className="border-0 p-0 m-0 min-w-0 flex flex-col gap-6">
					<div>
						<label htmlFor="deck-title" className="block mb-1 font-bold">Title</label>
						<input id="deck-title" value={title} onChange={onType(setTitle)} maxLength={MAX_DECK_TITLE_LENGTH} autoComplete="off" placeholder="Our group chat" className={field} />
					</div>

					<div>
						<label htmlFor="deck-csv" className="block mb-1 font-bold">Import a CSV</label>
						<p id="deck-csv-help" className="m-0 mb-2 text-sm text-muted">
							Got a list already? Put it in two columns, type and text. Cards are added to whatever you've typed.{' '}
							<a href="/deck-template.csv" download className="text-paper underline underline-offset-4 font-bold">Download the template</a>
						</p>
						<input
							id="deck-csv"
							type="file"
							accept=".csv,text/csv"
							aria-describedby="deck-csv-help"
							onChange={handleImport}
							className="block w-full text-sm text-muted file:mr-3 file:min-h-[48px] file:px-5 file:border-2 file:border-solid file:border-table-line file:rounded-lg file:bg-transparent file:text-paper file:font-bold file:text-base file:cursor-pointer"
						/>
						{imported && <div className="mt-3"><Notice kind={imported.kind}>{imported.text}</Notice></div>}
					</div>

					<div>
						<label htmlFor="deck-prompts" className="block mb-1 font-bold">Prompts, one per line</label>
						<p id="deck-prompts-help" className="m-0 mb-2 text-sm text-muted">Type _ for each blank, up to three. A prompt with no blank takes one answer.</p>
						<textarea id="deck-prompts" aria-describedby="deck-prompts-help" value={prompts} onChange={onType(setPrompts)} rows={8} placeholder="My therapist says I need to stop _." className={field} />
					</div>

					<div>
						<label htmlFor="deck-answers" className="block mb-1 font-bold">Answers, one per line</label>
						<textarea id="deck-answers" value={answers} onChange={onType(setAnswers)} rows={12} placeholder="Crying in the car, again." className={field} />
					</div>

					<div aria-live="polite">
						<p className="m-0 font-bold">
							{countOf(promptCount, 'prompt')} and {countOf(answerCount, 'answer')}
							{playsAlone(promptCount, answerCount) && `: seats up to ${deckSeats(answerCount)} with 10-card hands`}
						</p>
						<p className="m-0 mt-1 text-sm text-muted">
							{total > MAX_DECK_CARDS
								? `A deck holds ${MAX_DECK_CARDS} cards. Take out ${total - MAX_DECK_CARDS}.`
								: playsAlone(promptCount, answerCount)
									? 'Enough to play on its own, or mix it with the base game.'
									: `To play on its own it needs ${MIN_DECK_PROMPTS} prompts and ${MIN_DECK_ANSWERS} answers. With fewer, mix it with the base game.`}
						</p>
					</div>

					<p className="m-0 text-sm text-muted">
						Nobody checks decks before they're shared, so you're responsible for yours. Leave out real people's private details and follow the{' '}
						<Link to="/content-policy" className="text-paper underline underline-offset-4">content policy</Link>.
						A deck nobody plays or edits for 180 days is deleted.
					</p>

					{saved && <Notice kind={saved.kind}>{saved.text}</Notice>}
					<div className="flex flex-wrap items-center gap-3">
						<Button type="submit" disabled={busy || importing} text={busy ? 'Working…' : deckID ? 'Save changes' : 'Save this deck'} />
						{deckID && <button type="button" onClick={() => setConfirmingDelete(true)} className={ghostButton}>Delete this deck</button>}
					</div>
				</fieldset>
			</form>

			{confirmingDelete && (
				<ConfirmDialog
					title="Delete this deck?"
					message="Its links stop working and the cards can't be brought back."
					confirmLabel="Delete it"
					onConfirm={handleDelete}
					onCancel={closeDelete}
				/>
			)}
		</DeckPage>
	);
};

// Keyed, so going from a new deck to its edit page, or between decks, starts afresh.
const DeckEditorScreen = () => {
	const { deckID } = useParams();
	return <DeckEditor key={deckID ?? 'new'} deckID={deckID} />;
};

export default DeckEditorScreen;
