import React, { useEffect, useRef } from 'react';

export interface ConfirmDialogProps {
	title: string;
	message: string;
	confirmLabel: string;
	onConfirm: () => void;
	onCancel: () => void;
}

/**
 * In-app replacement for window.confirm, styled to DESIGN.md (paper sheet on the table).
 * Focus starts on Cancel so a stray Enter can't trigger a destructive action, Escape
 * cancels, and focus returns to whatever opened the dialog.
 */
const ConfirmDialog = ({ title, message, confirmLabel, onConfirm, onCancel }: ConfirmDialogProps) => {
	const cancelRef = useRef<HTMLButtonElement>(null);
	const dialogRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null;
		cancelRef.current?.focus();
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				// The dialog is modal, so Escape is ours alone: don't let page-level handlers see it.
				// This also runs before React's root listener, so onKeyDown Escape inside the dialog never fires.
				event.preventDefault();
				event.stopImmediatePropagation();
				onCancel();
			}
			// aria-modal doesn't stop Tab, so wrap focus between the dialog's buttons.
			if (event.key === 'Tab') {
				const buttons = dialogRef.current?.querySelectorAll<HTMLElement>('button');
				if (!buttons?.length) return;
				const first = buttons[0];
				const last = buttons[buttons.length - 1];
				const inside = dialogRef.current?.contains(document.activeElement);
				if (event.shiftKey && (!inside || document.activeElement === first)) {
					event.preventDefault();
					last.focus();
				} else if (!event.shiftKey && (!inside || document.activeElement === last)) {
					event.preventDefault();
					first.focus();
				}
			}
		};
		// Capture phase on window runs before any document or element keydown listener.
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			window.removeEventListener('keydown', onKeyDown, true);
			opener?.focus?.();
		};
	}, [onCancel]);

	return (
		<div className="fixed inset-0 z-[1010] bg-ink/70 flex items-center justify-center p-4" onClick={onCancel}>
			<div
				ref={dialogRef}
				role="alertdialog"
				aria-modal="true"
				aria-labelledby="confirm-dialog-title"
				aria-describedby="confirm-dialog-message"
				className="bg-paper text-ink rounded-lg shadow-card w-full max-w-sm p-6"
				onClick={(event) => event.stopPropagation()}
			>
				<h2 id="confirm-dialog-title" className="font-display-tight text-[28px] leading-none m-0 mb-3">{title}</h2>
				<p id="confirm-dialog-message" className="m-0 mb-6 text-base leading-normal">{message}</p>
				<div className="flex justify-end gap-3">
					<button
						ref={cancelRef}
						type="button"
						onClick={onCancel}
						className="px-5 min-h-[48px] border-2 border-ink rounded-lg bg-transparent hover:bg-paper-shade font-bold cursor-pointer"
					>
						Cancel
					</button>
					<button
						type="button"
						onClick={onConfirm}
						className="px-5 min-h-[48px] bg-pink text-ink rounded-lg border-0 shadow-press hover:bg-pink-hover active:translate-y-0.5 active:shadow-none font-bold cursor-pointer"
					>
						{confirmLabel}
					</button>
				</div>
			</div>
		</div>
	);
};

export default ConfirmDialog;
