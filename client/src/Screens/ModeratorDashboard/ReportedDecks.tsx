import { useCallback, useEffect, useRef, useState } from 'react';
import { getReportedDecks, moderateDeck } from '@/api';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog';
import { DECK_REPORT_REASONS, ReportedDeck } from '@/types';
import { countOf } from '@/utils/deck';

const button = 'px-4 min-h-[48px] font-bold bg-gray-100 text-gray-800 border-2 border-gray-300 rounded-md cursor-pointer hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed';

// Player-made decks with open reports, most reported first.
const ReportedDecks = () => {
	const [decks, setDecks] = useState<ReportedDeck[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [removing, setRemoving] = useState<ReportedDeck | null>(null);
	const closeRemove = useCallback(() => setRemoving(null), []);

	const latestLoad = useRef(0);
	const load = useCallback(async () => {
		const thisLoad = ++latestLoad.current; // a slower, older reply must not bring back a removed deck
		try {
			const reported = await getReportedDecks();
			if (thisLoad !== latestLoad.current) return;
			setDecks(reported);
			setError(null);
		} catch (err) {
			if (thisLoad === latestLoad.current) setError((err as Error).message);
		}
	}, []);
	useEffect(() => { load(); }, [load]);

	const moderate = async (id: string, action: 'remove' | 'dismiss') => {
		closeRemove();
		setBusy(true);
		try {
			await moderateDeck(id, action);
			await load();
		} catch (err) {
			setError((err as Error).message);
		} finally {
			setBusy(false);
		}
	};

	return (
		<section aria-labelledby="reported-decks" className="bg-white text-black rounded-xl p-4 md:p-8 mt-8 shadow-[0_2px_8px_rgba(0,0,0,0.05)]">
			<div className="flex flex-wrap justify-between items-center gap-4 mb-6">
				<h2 id="reported-decks" className="text-[1.8rem]">Reported Decks{decks && ` (${decks.length})`}</h2>
				<button type="button" onClick={load} disabled={busy} className={button}>Refresh</button>
			</div>
			{error && <p role="alert" className="mb-4 p-4 rounded-lg bg-error text-ink font-bold">{error}</p>}
			{!decks && !error && <p className="text-gray-600">Loading reported decks...</p>}
			{decks?.length === 0 && <p className="text-gray-600">No decks have been reported.</p>}
			<ul className="list-none p-0 m-0 space-y-6">
				{decks?.map(reported => {
					const { deck, reportCount, reports } = reported;
					return (
						<li key={deck.id} className="border-2 border-gray-300 rounded-lg p-4">
							<h3 className="text-xl font-bold m-0 break-words">
								<a href={`/decks/${deck.id}`} target="_blank" rel="noopener noreferrer" className="text-link-paper underline">{deck.title}</a>
							</h3>
							<p className="my-2 text-gray-600">
								{countOf(reportCount, 'report')}{reports.length < reportCount && `, latest ${reports.length} shown`}
							</p>
							<ul className="list-disc pl-5 my-3 space-y-1">
								{reports.map((report, i) => (
									<li key={i} className="break-words">
										<strong>{DECK_REPORT_REASONS[report.reason]}</strong>
										{report.details && `: ${report.details}`}
										<span className="text-gray-600"> ({new Date(report.at).toLocaleString()})</span>
									</li>
								))}
							</ul>
							<details className="my-3">
								<summary className="py-3 font-bold cursor-pointer">Read all {countOf(deck.prompts.length + deck.answers.length, 'card')}</summary>
								<ul className="list-disc pl-5 space-y-1">
									{deck.prompts.map(text => <li key={`Q${text}`} className="break-words"><strong>Prompt:</strong> {text}</li>)}
									{deck.answers.map(text => <li key={`A${text}`} className="break-words">{text}</li>)}
								</ul>
							</details>
							<div className="flex flex-wrap gap-3">
								<button type="button" disabled={busy} onClick={() => setRemoving(reported)} className={button}>Remove deck</button>
								<button type="button" disabled={busy} onClick={() => moderate(deck.id, 'dismiss')} className={button}>Keep deck, clear reports</button>
							</div>
						</li>
					);
				})}
			</ul>
			{removing && (
				<ConfirmDialog
					title="Remove this deck?"
					message={`"${removing.deck.title}" can't be opened or played again, and there's no undo here. Games already running finish with it.`}
					confirmLabel="Remove it"
					onConfirm={() => moderate(removing.deck.id, 'remove')}
					onCancel={closeRemove}
				/>
			)}
		</section>
	);
};

export default ReportedDecks;
