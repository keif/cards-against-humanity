import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import LicenseScreen from './LicenseScreen';

describe('LicenseScreen', () => {
	const renderPage = () => render(<MemoryRouter><LicenseScreen /></MemoryRouter>);

	it('limits only the card text to non-commercial use in the footer', () => {
		renderPage();

		expect(screen.getByRole('contentinfo')).toHaveTextContent(
			'The code is open source under the MIT License. The card text is for non-commercial use only.'
		);
	});

	it('never limits the MIT-licensed code to non-commercial use', () => {
		const { container } = renderPage();

		expect(screen.getByText('You can use it for commercial or non-commercial purposes')).toBeInTheDocument();
		expect(container).not.toHaveTextContent(/implementation is provided/i);
		expect(container).not.toHaveTextContent(/educational and non-commercial/i);
	});
});
