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
      setWordLevel: { useMutation: vi.fn() },
    },
  },
}));

const calls: Record<string, Mock> = {};
beforeEach(() => {
  for (const name of [
    'add',
    'setLevel',
    'remove',
    'addWord',
    'removeWord',
    'setWordLevel',
  ] as const) {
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
        words: [{ id: 'w1', word: 'dextrose', level: null }],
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
    fireEvent.click(screen.getByRole('button', { name: 'Add allergy' }));
    expect(calls.add).toHaveBeenCalledWith({ key: 'peanut', level: 'avoid' }, expect.anything());
    fireEvent.change(screen.getByLabelText('Or one Hearth doesn’t list'), {
      target: { value: 'Mango' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add your own allergy' }));
    expect(calls.add).toHaveBeenCalledWith({ label: 'Mango', level: 'avoid' }, expect.anything());
  });

  it('asks before it stops warning, and refuses a word that could never match', () => {
    render(<AllergenSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching for Shellfish' }));
    expect(calls.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop warning' }));
    expect(calls.remove).toHaveBeenCalledWith({ id: 'a1' }, expect.anything());
    fireEvent.change(screen.getByLabelText('A word for Shellfish'), { target: { value: '+++' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add word' })[0]!);
    expect(calls.addWord).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Use letters or numbers.');
  });

  it('sets a word’s own level, and adds one of Hearth’s words with a level', () => {
    render(<AllergenSettings />);
    fireEvent.change(screen.getByLabelText('How much dextrose matters'), {
      target: { value: 'check' },
    });
    expect(calls.setWordLevel).toHaveBeenCalledWith({ id: 'w1', level: 'check' });
    const cornWords = screen.getByLabelText('A word for Corn').closest('form')!;
    fireEvent.change(within(cornWords).getByLabelText('A word for Corn'), {
      target: { value: 'baking powder' },
    });
    fireEvent.change(within(cornWords).getByLabelText('How much it matters'), {
      target: { value: 'ignore' },
    });
    fireEvent.click(within(cornWords).getByRole('button', { name: 'Add word' }));
    expect(calls.addWord).toHaveBeenCalledWith({
      allergenId: 'a2',
      word: 'baking powder',
      level: 'ignore',
    });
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
    expect(screen.getByText('Contains shellfish (shrimp)')).toBeInTheDocument();
    expect(screen.getByText('Check corn (cornstarch)')).toBeInTheDocument();
  });
});
