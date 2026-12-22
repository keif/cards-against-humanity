import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

let listener: ((connected: boolean) => void) | undefined;
const stop = vi.fn();
vi.mock('@/api', () => ({
	onConnectionChange: (cb: (connected: boolean) => void) => { listener = cb; cb(true); return stop; },
}));

const { default: Banner } = await import('./ConnectionBanner');
const ConnectionBanner = ({ path = '/abc123' }: { path?: string }) => <MemoryRouter initialEntries={[path]}><Banner /></MemoryRouter>;

describe('ConnectionBanner', () => {
	it('shows nothing while connected', () => {
		render(<ConnectionBanner />);
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('says it is reconnecting while the connection is down, then goes away', () => {
		render(<ConnectionBanner />);
		act(() => listener?.(false));
		expect(screen.getByRole('status')).toHaveTextContent('HEADS UPReconnecting. Your hand is safe.');
		act(() => listener?.(true));
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('leaves hands out of it on the TV view', () => {
		render(<ConnectionBanner path="/tv/abc123" />);
		act(() => listener?.(false));
		expect(screen.getByRole('status')).toHaveTextContent('HEADS UPReconnecting to the game.');
	});

	it('stops listening when removed', () => {
		const { unmount } = render(<ConnectionBanner />);
		unmount();
		expect(stop).toHaveBeenCalled();
	});
});
