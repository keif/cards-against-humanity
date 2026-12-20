import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeck, deleteDeck, getDeck, updateDeck } from '@/api';
import { trackEvent } from '@/utils/analytics';
import DeckEditorScreen from './DeckEditorScreen';

vi.mock('@/api', () => ({ createDeck: vi.fn(), deleteDeck: vi.fn(), getDeck: vi.fn(), updateDeck: vi.fn() }));
vi.mock('@/utils/analytics', () => ({ trackEvent: vi.fn() }));

const ID = '0123456789abcdef';
const stored = { id: ID, title: 'Our chat', prompts: ['Why _?'], answers: ['Puppies', 'Soup'], createdAt: '', updatedAt: '' };

const open = (path: string) => render(
	<MemoryRouter initialEntries={[path]}>
		<Routes>
			<Route path="/decks/new" element={<DeckEditorScreen />} />
			<Route path="/decks/:deckID/edit" element={<DeckEditorScreen />} />
		</Routes>
	</MemoryRouter>
);
const prompts = () => screen.getByLabelText('Prompts, one per line') as HTMLTextAreaElement;
const answers = () => screen.getByLabelText('Answers, one per line') as HTMLTextAreaElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const importFile = (content: string | Uint8Array<ArrayBuffer>, name = 'deck.csv') => {
	const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
	const file = new File([bytes], name);
	file.arrayBuffer = async () => bytes.buffer as ArrayBuffer; // missing from the test DOM
	return userEvent.upload(screen.getByLabelText('Import a CSV'), file, { applyAccept: false });
};

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(getDeck).mockResolvedValue(stored);
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

describe('making a deck', () => {
	it('saves the lines as typed, then shows both links and remembers the key', async () => {
		vi.mocked(createDeck).mockResolvedValue({ id: ID, editKey: 'secret-key' });
		open('/decks/new');
		type(screen.getByLabelText('Title'), 'Our chat');
		type(prompts(), 'Why _?\n\nWho?');
		type(answers(), 'Puppies');
		await userEvent.click(screen.getByRole('button', { name: 'Save this deck' }));

		expect(createDeck).toHaveBeenCalledWith({ title: 'Our chat', prompts: ['Why _?', '', 'Who?'], answers: ['Puppies'] });
		expect(await screen.findByLabelText('Play link')).toHaveValue(`${window.location.origin}/decks/${ID}`);
		expect(screen.getByLabelText('Edit link')).toHaveValue(`${window.location.origin}/decks/${ID}/edit#secret-key`);
		expect(screen.getByText(/Keep the edit link somewhere safe/)).toBeInTheDocument();
		expect(localStorage.getItem(`deck-key:${ID}`)).toBe('secret-key');
		expect(vi.mocked(trackEvent).mock.calls).toEqual([['deck_created']]);
	});

	it('shows the server\'s reason and keeps what was typed', async () => {
		vi.mocked(createDeck).mockRejectedValue(new Error('Answer 14 is too long (120 of 112 characters)'));
		open('/decks/new');
		type(answers(), 'Puppies');
		await userEvent.click(screen.getByRole('button', { name: 'Save this deck' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Answer 14 is too long (120 of 112 characters)');
		expect(answers()).toHaveValue('Puppies');
		expect(trackEvent).not.toHaveBeenCalled();
	});

	it('still shows the edit link when the browser blocks storage', async () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.mocked(createDeck).mockResolvedValue({ id: ID, editKey: 'secret-key' });
		open('/decks/new');
		await userEvent.click(screen.getByRole('button', { name: 'Save this deck' }));
		expect(await screen.findByLabelText('Edit link')).toHaveValue(`${window.location.origin}/decks/${ID}/edit#secret-key`);
	});

	it('counts cards and seats as you type', () => {
		open('/decks/new');
		expect(screen.getByText('0 prompts and 0 answers')).toBeInTheDocument();
		type(prompts(), 'a\nb\nc\nd\ne');
		type(answers(), Array.from({ length: 42 }, (_, i) => `Answer ${i}`).join('\n'));
		expect(screen.getByText('5 prompts and 42 answers: seats up to 3 with 10-card hands')).toBeInTheDocument();
		type(answers(), Array.from({ length: 300 }, (_, i) => `Answer ${i}`).join('\n'));
		expect(screen.getByText('A deck holds 300 cards. Take out 5.')).toBeInTheDocument();
	});

	it('warns before a reload only while there are unsaved changes', () => {
		open('/decks/new');
		expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(true);
		type(answers(), 'Puppies');
		expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false);
	});
});

describe('importing a CSV', () => {
	it('adds to what was typed, and adds again when imported twice', async () => {
		open('/decks/new');
		type(answers(), 'Typed\n');
		await importFile('type,text\nprompt,Why?\nanswer,Soup\njoke,x');
		expect(await screen.findByText('Added 1 prompt and 1 answer. Skipped 1 row: 4.')).toBeInTheDocument();
		expect(prompts()).toHaveValue('Why?');
		expect(answers()).toHaveValue('Typed\nSoup');
		await importFile('type,text\nprompt,Why?\nanswer,Soup\njoke,x');
		await waitFor(() => expect(answers()).toHaveValue('Typed\nSoup\nSoup'));
		expect(screen.getByText('1 prompt and 2 answers')).toBeInTheDocument(); // repeats don't count
	});

	it('names only the first rows when many are skipped', async () => {
		open('/decks/new');
		await importFile(`type,text\n${'joke,x\n'.repeat(12)}`);
		expect(await screen.findByText('No cards found in that file. Skipped 12 rows: 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 2 more.')).toBeInTheDocument();
	});

	it.each([
		['deck.xlsx', 'PK', /Save it as CSV first/],
		['deck.csv', new Uint8Array(1_000_001), /under 1 MB/],
		['deck.csv', '', /empty/],
	])('refuses %s with a reason and changes nothing', async (name, content, message) => {
		open('/decks/new');
		type(answers(), 'Typed');
		await importFile(content, name);
		expect(await screen.findByRole('alert')).toHaveTextContent(message);
		expect(answers()).toHaveValue('Typed');
	});
});

describe('saving during an import', () => {
	it('waits until the file has been read', async () => {
		open('/decks/new');
		const file = new File([''], 'deck.csv');
		let finishRead: (bytes: ArrayBuffer) => void = () => {};
		file.arrayBuffer = () => new Promise(resolve => { finishRead = resolve; });
		await userEvent.upload(screen.getByLabelText('Import a CSV'), file);
		expect(screen.getByRole('button', { name: 'Save this deck' })).toBeDisabled();

		finishRead(new TextEncoder().encode('type,text\nanswer,Soup').buffer as ArrayBuffer);
		await waitFor(() => expect(answers()).toHaveValue('Soup'));
		expect(screen.getByRole('button', { name: 'Save this deck' })).toBeEnabled();
	});
});

describe('editing a deck', () => {
	it('uses the key in the link, and remembers it once a save shows it works', async () => {
		vi.mocked(updateDeck).mockResolvedValue({ success: true });
		open(`/decks/${ID}/edit#from-link`);
		expect(await screen.findByLabelText('Title')).toHaveValue('Our chat');
		expect(answers()).toHaveValue('Puppies\nSoup');
		expect(localStorage.getItem(`deck-key:${ID}`)).toBeNull();
		type(answers(), 'Puppies');
		await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
		expect(updateDeck).toHaveBeenCalledWith(ID, 'from-link', { title: 'Our chat', prompts: ['Why _?'], answers: ['Puppies'] });
		expect(await screen.findByText(/Changes saved/)).toBeInTheDocument();
		expect(localStorage.getItem(`deck-key:${ID}`)).toBe('from-link');
	});

	it('uses the remembered key when the link has none', async () => {
		localStorage.setItem(`deck-key:${ID}`, 'remembered');
		open(`/decks/${ID}/edit`);
		expect(await screen.findByLabelText('Edit link')).toHaveValue(`${window.location.origin}/decks/${ID}/edit#remembered`);
	});

	it('says so when there is no key at all', () => {
		open(`/decks/${ID}/edit`);
		expect(screen.getByRole('alert')).toHaveTextContent('This browser can\'t edit that deck');
		expect(getDeck).not.toHaveBeenCalled();
	});

	it('shows why a deck could not be loaded, with no form to save over it', async () => {
		vi.mocked(getDeck).mockRejectedValue(new Error('No deck here. It may have expired or been removed.'));
		open(`/decks/${ID}/edit#key`);
		expect(await screen.findByRole('alert')).toHaveTextContent('No deck here');
		expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
	});

	it('deletes only after confirming, and forgets the key', async () => {
		localStorage.setItem(`deck-key:${ID}`, 'k');
		vi.mocked(deleteDeck).mockResolvedValue({ success: true });
		open(`/decks/${ID}/edit`);
		await userEvent.click(await screen.findByRole('button', { name: 'Delete this deck' }));
		await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(deleteDeck).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Delete this deck' }));
		await userEvent.click(screen.getByRole('button', { name: 'Delete it' }));
		expect(deleteDeck).toHaveBeenCalledWith(ID, 'k');
		expect(await screen.findByRole('heading', { name: 'Deck deleted' })).toBeInTheDocument();
		expect(localStorage.getItem(`deck-key:${ID}`)).toBeNull();
	});
});

describe('leaving with unsaved work', () => {
	it('brings a new deck back, and forgets it once saved', async () => {
		vi.mocked(createDeck).mockResolvedValue({ id: ID, editKey: 'secret-key' });
		const first = open('/decks/new');
		type(screen.getByLabelText('Title'), 'Our chat');
		type(answers(), 'Puppies\nSoup');
		first.unmount();

		const second = open('/decks/new');
		expect(screen.getByLabelText('Title')).toHaveValue('Our chat');
		expect(answers()).toHaveValue('Puppies\nSoup');
		expect(screen.getByText(/Your unsaved changes are still here/)).toBeInTheDocument();
		await userEvent.click(screen.getByRole('button', { name: 'Save this deck' }));
		await screen.findByLabelText('Play link');
		second.unmount();

		open('/decks/new');
		expect(answers()).toHaveValue('');
	});

	it('keeps edits over the saved deck until they are saved', async () => {
		vi.mocked(updateDeck).mockResolvedValue({ success: true });
		const first = open(`/decks/${ID}/edit#secret-key`);
		await waitFor(() => expect(answers()).toHaveValue('Puppies\nSoup'));
		type(answers(), 'Kittens');
		first.unmount();

		const second = open(`/decks/${ID}/edit#secret-key`);
		expect(await screen.findByLabelText('Answers, one per line')).toHaveValue('Kittens');
		await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
		await screen.findByText(/Changes saved/);
		second.unmount();

		open(`/decks/${ID}/edit#secret-key`);
		await waitFor(() => expect(answers()).toHaveValue('Puppies\nSoup'));
	});

	it('ignores a damaged draft', () => {
		sessionStorage.setItem('deck-draft:new', '{oops');
		open('/decks/new');
		expect(answers()).toHaveValue('');
	});
});
