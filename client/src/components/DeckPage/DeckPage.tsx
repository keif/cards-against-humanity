import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import FooterSection from '@/Screens/HomeScreen/FooterSection';
import { Table } from '@/components/Table/Table';

// Shared by the two deck screens: the page frame, and the pieces both of them show.

export const ghostButton = 'inline-flex items-center justify-center min-h-[48px] px-5 border-2 border-table-line rounded-lg bg-transparent text-paper font-bold no-underline cursor-pointer hover:border-muted disabled:opacity-45 disabled:cursor-not-allowed';
export const field = 'w-full min-h-[48px] px-4 py-3 text-base bg-table-raised text-paper border-2 border-table-line rounded-lg placeholder:text-muted';

export const DeckPage = ({ title, children }: { title: string; children: ReactNode }) => (
	<div className="flex flex-col flex-1">
		<div className="flex-1">
			<Table>
				<main className="max-w-[760px] mx-auto px-4 md:px-8 pt-6 pb-16">
					<Link to="/" className="inline-flex items-center min-h-[48px] text-sm font-bold text-muted no-underline hover:text-paper">
						← Back to Home
					</Link>
					<h1 className="font-display-tight text-[clamp(2.25rem,6vw,3.5rem)] leading-[0.95] m-0 mt-2 mb-6 break-words">{title}</h1>
					{children}
				</main>
			</Table>
		</div>
		<FooterSection />
	</div>
);

const TAGS = {
	error: ['NOPE', 'bg-error'],
	warning: ['HEADS UP', 'bg-riso-yellow'],
	success: ['DONE', 'bg-success'],
} as const;

export const Notice = ({ kind, children }: { kind: keyof typeof TAGS; children: ReactNode }) => (
	<p role={kind === 'error' ? 'alert' : 'status'} className="m-0 flex items-start gap-2 text-paper">
		<span className={`shrink-0 font-mono font-bold text-xs ${TAGS[kind][1]} text-ink px-1.5 py-0.5 rounded-sm`}>{TAGS[kind][0]}</span>
		<span className="min-w-0 break-words">{children}</span>
	</p>
);

export const LinkField = ({ label, url, copyLabel, hint }: { label: string; url: string; copyLabel: string; hint: string }) => {
	const id = useId();
	const [result, setResult] = useState<'copied' | 'failed' | null>(null);

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(url);
			setResult('copied');
		} catch {
			setResult('failed');
		}
	};

	return (
		<div>
			<label htmlFor={id} className="block mb-1 font-bold">{label}</label>
			<div className="flex flex-wrap gap-2">
				<input id={id} readOnly value={url} onFocus={event => event.target.select()} className={`${field} flex-1 basis-[200px] min-w-0 font-mono text-base`} />
				<button type="button" onClick={copy} className={ghostButton}>{copyLabel}</button>
			</div>
			<p className="m-0 mt-1 text-sm text-muted" aria-live="polite">
				{result === 'copied' ? 'Copied.' : result === 'failed' ? 'Couldn\'t copy it. Select the link and copy it yourself.' : hint}
			</p>
		</div>
	);
};
