import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MealSlotSettings } from './MealSlotSettings';
import { trpc } from '../lib/trpc';

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(),
    slot: {
      list: { useQuery: vi.fn() },
      add: { useMutation: vi.fn() },
      rename: { useMutation: vi.fn() },
      move: { useMutation: vi.fn() },
      setHidden: { useMutation: vi.fn() },
      setTypes: { useMutation: vi.fn() },
    },
  },
}));

const slot = trpc.slot as unknown as Record<string, Record<string, Mock>>;
const calls: Record<string, Mock> = {};

function slots(list: Array<{ id: string; name: string; hidden?: boolean; types?: string[] }>) {
  slot.list!.useQuery!.mockReturnValue({
    data: list.map((s, position) => ({
      id: s.id,
      name: s.name,
      position,
      hidden: s.hidden ?? false,
      suggestedTypes: s.types ?? [],
    })),
    isError: false,
  });
}

beforeEach(() => {
  for (const name of ['add', 'rename', 'move', 'setHidden', 'setTypes']) {
    calls[name] = vi.fn();
    slot[name]!.useMutation!.mockReturnValue({
      mutate: calls[name],
      isPending: false,
      isError: false,
      error: null,
      reset: vi.fn(),
    });
  }
  (trpc.useUtils as unknown as Mock).mockReturnValue({
    slot: { list: { invalidate: vi.fn() } },
    plan: { week: { invalidate: vi.fn() } },
  });
  slots([
    { id: 's1', name: 'Breakfast', types: ['breakfast'] },
    { id: 's2', name: 'Lunch', types: ['lunch'] },
    { id: 's3', name: 'Snack', hidden: true },
    { id: 's4', name: 'Dinner', types: ['dinner'] },
  ]);
});

afterEach(cleanup);

describe('MealSlotSettings (D67)', () => {
  it('lists the slots in order, hidden ones marked, and moves one', () => {
    render(<MealSlotSettings />);
    const rows = screen.getAllByRole('listitem');
    // Each row's name is the text before its Rename button.
    expect(rows.map((r) => r.textContent!.split('Rename')[0])).toEqual([
      'Breakfast',
      'Lunch',
      'Snack hidden',
      'Dinner',
    ]);
    expect(screen.getByRole('button', { name: 'Move Breakfast earlier' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Dinner earlier' }));
    expect(calls.move).toHaveBeenCalledWith({ id: 's4', direction: 'up' });
  });

  it('hides and shows a slot, but never the last one shown', () => {
    render(<MealSlotSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Show Snack' }));
    expect(calls.setHidden).toHaveBeenCalledWith({ id: 's3', hidden: false });
    fireEvent.click(screen.getByRole('button', { name: 'Hide Lunch' }));
    expect(calls.setHidden).toHaveBeenLastCalledWith({ id: 's2', hidden: true });
    cleanup();
    slots([
      { id: 's1', name: 'Breakfast', hidden: true },
      { id: 's4', name: 'Dinner' },
    ]);
    render(<MealSlotSettings />);
    expect(screen.getByRole('button', { name: 'Hide Dinner' })).toBeDisabled();
  });

  it('adds a slot, refusing a name already used, and renames one', () => {
    render(<MealSlotSettings />);
    fireEvent.change(screen.getByLabelText('Add a slot'), { target: { value: '  dinner ' } });
    expect(screen.getByRole('button', { name: 'Add slot' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Add a slot'), { target: { value: 'Packed lunch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add slot' }));
    expect(calls.add).toHaveBeenCalledWith({ name: 'Packed lunch' }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Rename Lunch' }));
    fireEvent.change(screen.getByLabelText('New name for Lunch'), {
      target: { value: 'School lunch' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.rename).toHaveBeenCalledWith(
      { id: 's2', name: 'School lunch' },
      expect.anything(),
    );
  });

  it('sets the recipe types a slot suggests first', () => {
    render(<MealSlotSettings />);
    const lunch = screen.getByRole('group', { name: 'Types Lunch suggests' });
    fireEvent.click(within(lunch).getByLabelText('Snack'));
    expect(calls.setTypes).toHaveBeenCalledWith({ id: 's2', types: ['lunch', 'snack'] });
    fireEvent.click(within(lunch).getByLabelText('Lunch'));
    expect(calls.setTypes).toHaveBeenLastCalledWith({ id: 's2', types: [] });
  });
});
