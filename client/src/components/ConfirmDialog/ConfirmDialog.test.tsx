import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog';

const renderDialog = () => {
	const onConfirm = vi.fn();
	const onCancel = vi.fn();
	render(
		<ConfirmDialog
			title="Discard this card?"
			message="You get a new random card."
			confirmLabel="Discard it"
			onConfirm={onConfirm}
			onCancel={onCancel}
		/>
	);
	return { onConfirm, onCancel };
};

describe('ConfirmDialog', () => {
	it('is a labelled alert dialog', () => {
		renderDialog();
		const dialog = screen.getByRole('alertdialog', { name: 'Discard this card?' });
		expect(dialog).toHaveAttribute('aria-modal', 'true');
		expect(dialog).toHaveAccessibleDescription('You get a new random card.');
	});

	it('focuses Cancel first so a stray Enter does nothing destructive', () => {
		renderDialog();
		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('confirms only from the confirm button', async () => {
		const { onConfirm, onCancel } = renderDialog();
		await userEvent.click(screen.getByRole('button', { name: 'Discard it' }));
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onCancel).not.toHaveBeenCalled();
	});

	it('cancels from the Cancel button, Escape, or a click on the backdrop', async () => {
		const { onConfirm, onCancel } = renderDialog();
		await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await userEvent.keyboard('{Escape}');
		await userEvent.click(screen.getByRole('alertdialog').parentElement!);
		expect(onCancel).toHaveBeenCalledTimes(3);
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('does not cancel when clicking inside the dialog', async () => {
		const { onCancel } = renderDialog();
		await userEvent.click(screen.getByText('You get a new random card.'));
		expect(onCancel).not.toHaveBeenCalled();
	});

	it('returns focus to the element that opened it', () => {
		const opener = document.createElement('button');
		document.body.appendChild(opener);
		opener.focus();
		const { unmount } = render(
			<ConfirmDialog title="T" message="M" confirmLabel="OK" onConfirm={vi.fn()} onCancel={vi.fn()} />
		);
		expect(opener).not.toHaveFocus();
		unmount();
		expect(opener).toHaveFocus();
		opener.remove();
	});
});
