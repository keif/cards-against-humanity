import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { parseDeckCsv } from './deckCsv';

const parse = (csv: string) => parseDeckCsv(new TextEncoder().encode(csv).buffer as ArrayBuffer);
const deck = (prompts: string[], answers: string[], skipped: number[] = []) => ({ prompts, answers, skipped });

describe('parseDeckCsv', () => {
	it('sorts rows into prompts and answers', () => {
		expect(parse('type,text\nprompt,Why _?\nanswer,Puppies')).toEqual(deck(['Why _?'], ['Puppies']));
	});

	it('finds the columns in any order and case, and ignores the others', () => {
		expect(parse('Notes, TEXT ,Type\nmine,Puppies, Answer \n,Why?,PROMPT')).toEqual(deck(['Why?'], ['Puppies']));
	});

	it('reads quoted commas, doubled quotes and line breaks inside a cell', () => {
		expect(parse('type,text\nanswer,"Crying, again"\nanswer,"Saying ""hi"""\r\nanswer,"Two\r\nlines"'))
			.toEqual(deck([], ['Crying, again', 'Saying "hi"', 'Two lines']));
	});

	it('keeps a quote in the middle of a cell as typed', () => {
		expect(parse('type,text\nanswer,A 6" sub\nanswer,Next')).toEqual(deck([], ['A 6" sub', 'Next']));
	});

	it.each([['Windows', '\r\n'], ['old Mac', '\r'], ['Unix', '\n']])('reads %s line endings', (_name, eol) => {
		expect(parse(['type,text', 'answer,One', 'answer,Two', ''].join(eol))).toEqual(deck([], ['One', 'Two']));
	});

	it.each([[';'], ['\t']])('reads files separated by %j', separator => {
		expect(parse(`type${separator}text\nanswer${separator}Salt, pepper`)).toEqual(deck([], ['Salt, pepper']));
	});

	it('ignores a byte-order mark', () => {
		expect(parse('\ufefftype,text\nanswer,One')).toEqual(deck([], ['One']));
	});

	it('falls back to Windows-1252, as older Excel saves it', () => {
		const bytes = Uint8Array.from('type,text\nanswer,It\x92s caf\xe9 time', char => char.charCodeAt(0));
		expect(parseDeckCsv(bytes.buffer)).toEqual(deck([], ['It\u2019s caf\u00e9 time']));
	});

	it('skips unknown types and blank text, naming rows as the spreadsheet does', () => {
		expect(parse('type,text\nanswer,One\n\njoke,Two\nanswer,\n,Three\nprompt\nanswer,Four'))
			.toEqual(deck([], ['One', 'Four'], [4, 5, 6, 7]));
	});

	it('counts a cell with a line break as one row', () => {
		expect(parse('type,text\nanswer,"a\nb"\nnope,x')).toEqual(deck([], ['a b'], [3]));
	});

	it('leaves HTML as plain text', () => {
		expect(parse('type,text\nanswer,<img src=x onerror=alert(1)>')).toEqual(deck([], ['<img src=x onerror=alert(1)>']));
	});

	it('finds nothing in a file with only a header', () => {
		expect(parse('type,text\n')).toEqual(deck([], []));
	});

	it.each([
		['an empty file', '', /empty/],
		['a file of blank lines', '\n \n', /empty/],
		['a missing header', 'prompt,Why?\nanswer,One', /type and text/],
		['half a header', 'type,card\nanswer,One', /type and text/],
		['an unclosed quote', 'type,text\nanswer,One\nanswer,"Two\nanswer,Three', /Row 3 has an opening quote/],
	])('refuses %s', (_name, csv, message) => {
		expect(parse(csv)).toEqual({ error: expect.stringMatching(message) });
	});

	it('reads the template people download', () => {
		const file = readFileSync('public/deck-template.csv');
		const template = parseDeckCsv(new Uint8Array(file).buffer);
		expect(template).toMatchObject({ skipped: [] });
		expect(template).toHaveProperty('prompts.length', 3);
		expect(template).toHaveProperty('answers.length', 3);
	});
});
