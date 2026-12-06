import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { AllergenSettings } from './AllergenSettings';
import { AllergenBadges } from './AllergenBadges';
import { trpc } from '../lib/trpc';

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(() => ({
      allergen: { invalidate: vi.fn() },
      plan: { week: { invalidate: vi.fn() } },
    })),
    allergen: {
      list: { useQuery: vi.fn() },
      add: { useMutation: vi.fn() },
      setLevel: { useMutation: vi.fn() },
      remove: { useMutation: vi.fn() },
      addWord: { useMutation: vi.fn() },
      removeWord: { useMutation: vi.fn() },
    },
  },
}));

const calls: Record<string, Mock> = {};
beforeEach(() => {
  for (const name of ['add', 'setLevel', 'remove', 'addWord', 'removeWord'] as const) {
    calls[name] = vi.fn();
    (trpc.allergen[name].useMutation as unknown as Mock).mockReturnValue({
      mutate: calls[name],
      isPending: false,
      isError: false,
    });
  }
  (trpc.allergen.list.useQuery as unknown as Mock).mockReturnValue({
    data: [
      { id: 'a1', key: 'shellfish', label: 'Shellfish', level: 'avoid', words: [] },
      {
        id: 'a2',
        key: 'corn',
        label: 'Corn',
        level: 'check',
        words: [{ id: 'w1', word: 'dextrose' }],
      },
    ],
    isError: false,
  });
});
afterEach(cleanup);

describe('AllergenSettings (D66)', () => {
  it('lists the household allergens and changes a level', () => {
    render(<AllergenSettings />);
    fireEvent.change(screen.getByLabelText('How Corn affects you'), { target: { value: 'avoid' } });
    expect(calls.setLevel).toHaveBeenCalledWith({ id: 'a2', level: 'avoid' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove dextrose from Corn' }));
    expect(calls.removeWord).toHaveBeenCalledWith({ id: 'w1' });
  });

  it('adds one Hearth knows, only from those not yet watched, or one of the household’s own', () => {
    render(<AllergenSettings />);
    const select = screen.getByLabelText('Add an allergy');
    expect(within(select).queryByRole('option', { name: 'Shellfish' })).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'peanut' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    expect(calls.add).toHaveBeenCalledWith({ key: 'peanut', level: 'avoid' }, expect.anything());
    fireEvent.change(screen.getByLabelText('Or one Hearth doesn’t list'), {
      target: { value: 'Mango' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]!);
    expect(calls.add).toHaveBeenCalledWith({ label: 'Mango', level: 'avoid' }, expect.anything());
  });

  it('says meals are not being checked when the allergies cannot load', () => {
    (trpc.allergen.list.useQuery as unknown as Mock).mockReturnValue({
      data: undefined,
      isError: true,
    });
    render(<AllergenSettings />);
    expect(screen.getByRole('alert')).toHaveTextContent('meals are not being checked');
  });
});

describe('AllergenBadges', () => {
  it('says avoid and check in words', () => {
    render(
      <AllergenBadges
        hits={[
          { label: 'Shellfish', level: 'avoid', words: ['shrimp'] },
          { label: 'Corn', level: 'check', words: ['cornstarch'] },
        ]}
      />,
    );
    expect(screen.getByText('Contains shellfish')).toBeInTheDocument();
    expect(screen.getByText('Check corn')).toBeInTheDocument();
  });
});
