import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotFound } from './NotFound';

describe('NotFound', () => {
  it('says there is no page here and links back into the app', () => {
    render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'No page here' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'recipes' })).toHaveAttribute('href', '/recipes');
  });
});
