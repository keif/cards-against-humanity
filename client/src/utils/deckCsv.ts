// Reads a deck from a CSV file in the browser. The server's checks on save stay the only
// authority on what a deck may contain; this only sorts cells into prompts and answers.

export interface DeckCsv {
	prompts: string[];
	answers: string[];
	skipped: number[]; // rows as a spreadsheet numbers them: the first row of the file is 1
}

export const MAX_CSV_BYTES = 1_000_000;

// Excel saves ";" or tabs instead of commas in some regions.
const SEPARATORS = [',', ';', '\t'];

// Older Excel saves Windows-1252, which strict UTF-8 refuses. TextDecoder also drops a leading BOM.
const decode = (bytes: ArrayBuffer): string => {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
};

// Every line is a row, blank ones too, so row numbers match the spreadsheet. A quote opens a
// quoted cell only at the cell's start; elsewhere it's an ordinary character.
const parseRows = (text: string, separator: string): { rows: string[][]; unclosedRow?: number } => {
	const rows: string[][] = [[]];
	let cell = '';
	let quoted = false;
	const endCell = () => { rows[rows.length - 1].push(cell.replace(/\s+/g, ' ').trim()); cell = ''; };
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quoted) {
			if (char !== '"') cell += char;
			else if (text[i + 1] === '"') { cell += '"'; i++; }
			else quoted = false;
		} else if (char === '"' && !cell.trim()) {
			quoted = true;
			cell = '';
		} else if (char === separator) {
			endCell();
		} else if (char === '\n' || char === '\r') {
			if (char === '\r' && text[i + 1] === '\n') i++;
			endCell();
			rows.push([]);
		} else {
			cell += char;
		}
	}
	endCell();
	return { rows, unclosedRow: quoted ? rows.length : undefined };
};

const isBlank = (row: string[]) => row.every(cell => !cell);

export const parseDeckCsv = (bytes: ArrayBuffer): DeckCsv | { error: string } => {
	const text = decode(bytes);
	if (!text.trim()) return { error: 'That file is empty.' };

	for (const separator of SEPARATORS) {
		const { rows, unclosedRow } = parseRows(text, separator);
		const headerAt = rows.findIndex(row => !isBlank(row));
		const header = (rows[headerAt] ?? []).map(cell => cell.toLowerCase());
		const typeAt = header.indexOf('type');
		const textAt = header.indexOf('text');
		if (typeAt < 0 || textAt < 0) continue;
		// Everything after the quote was read as one cell, so nothing past it can be trusted.
		if (unclosedRow) return { error: `Row ${unclosedRow} has an opening quote with no closing quote.` };

		const deck: DeckCsv = { prompts: [], answers: [], skipped: [] };
		rows.forEach((row, i) => {
			if (i <= headerAt || isBlank(row)) return;
			const type = row[typeAt]?.toLowerCase();
			const card = row[textAt];
			if (card && type === 'prompt') deck.prompts.push(card);
			else if (card && type === 'answer') deck.answers.push(card);
			else deck.skipped.push(i + 1);
		});
		return deck;
	}
	return { error: 'The first row must name two columns: type and text. The template shows how.' };
};
