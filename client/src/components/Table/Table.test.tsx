import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlayArea, Table, Tray, TrayHeading, TrayNote } from './Table';

describe('Table', () => {
	it('shows the play area above the tray, with a page heading and note', () => {
		render(
			<Table>
				<PlayArea>Prompt card</PlayArea>
				<Tray>
					<TrayHeading>Players Joined</TrayHeading>
					<TrayNote>Need 2 more</TrayNote>
				</Tray>
			</Table>
		);
		expect(screen.getByRole('heading', { level: 1, name: 'Players Joined' })).toBeInTheDocument();
		const played = screen.getByText('Prompt card');
		const note = screen.getByText('Need 2 more');
		expect(played.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('renders when there is nothing to show yet', () => {
		const { container } = render(<Table><PlayArea>{null}</PlayArea><Tray>{null}</Tray></Table>);
		expect(container).toHaveTextContent('');
		expect(container.firstChild).toBeInTheDocument();
	});
});
