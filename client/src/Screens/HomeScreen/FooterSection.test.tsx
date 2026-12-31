import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import FooterSection from './FooterSection';

it('links to what\'s new', () => {
	render(<MemoryRouter><FooterSection /></MemoryRouter>);
	expect(screen.getByRole('link', { name: 'What\'s New' })).toHaveAttribute('href', '/whats-new');
});
