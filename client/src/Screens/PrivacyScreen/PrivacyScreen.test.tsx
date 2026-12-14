import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PrivacyScreen from './PrivacyScreen';

describe('PrivacyScreen', () => {
	it('discloses the cookieless, self-hosted analytics', () => {
		render(<MemoryRouter><PrivacyScreen /></MemoryRouter>);
		const section = screen.getByRole('heading', { name: 'Analytics' }).closest('section');
		expect(section).toHaveTextContent('self-hosted instance of Umami');
		expect(section).toHaveTextContent('Cookieless');
		expect(section).toHaveTextContent('not shared with third parties');
	});
});
