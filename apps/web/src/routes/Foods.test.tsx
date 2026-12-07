import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { FOOD_NAME_TAKEN_MESSAGE } from '@hearth/server/src/messages';
import { Foods } from './Foods';
import { trpc } from '../lib/trpc';

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(),
    food: {
      all: { useQuery: vi.fn() },
      setDepartment: { useMutation: vi.fn() },
      rename: { useMutation: vi.fn() },
      merge: { useMutation: vi.fn() },
      remove: { useMutation: vi.fn() },
      removeUnused: { useMutation: vi.fn() },
      setAlwaysHave: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      setBuyUnit: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      setStore: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      setBrand: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      mergeSuggestions: { useQuery: vi.fn(() => ({ data: [] })) },
      dismissMerge: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      brands: { useQuery: vi.fn(() => ({ data: [] })) },
      addBrand: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      removeBrand: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
    },
    allergen: {
      setLabelCheck: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
    },
    store: {
      list: { useQuery: vi.fn(() => ({ data: [] })) },
      add: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      move: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      rename: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
      remove: { useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })) },
    },
  },
}));

const FOODS = [
  {
    id: 'f1',
    name: 'green onions',
    normalizedName: 'green onion',
    department: 'Produce',
    alwaysHave: false,
    needNext: false,
    uses: 3,
  },
  {
    id: 'f2',
    name: 'scallions',
    normalizedName: 'scallion',
    department: null,
    alwaysHave: false,
    needNext: false,
    uses: 2,
  },
  {
    id: 'f3',
    name: 'old thing',
    normalizedName: 'old thing',
    department: null,
    alwaysHave: false,
    needNext: false,
    uses: 0,
  },
];

let setDepartment: Mock;
let rename: Mock;
let merge: Mock;
let remove: Mock;
let removeUnused: Mock;

beforeEach(() => {
  (trpc.food.mergeSuggestions.useQuery as unknown as Mock).mockReturnValue({ data: [] });
  (trpc.food.brands.useQuery as unknown as Mock).mockReturnValue({ data: [] });
  (trpc.food.all.useQuery as unknown as Mock).mockReturnValue({
    data: FOODS,
    isLoading: false,
    isError: false,
  });
  setDepartment = vi.fn();
  rename = vi.fn().mockResolvedValue(undefined);
  merge = vi.fn().mockResolvedValue(undefined);
  remove = vi.fn().mockResolvedValue(true);
  (trpc.food.setDepartment.useMutation as unknown as Mock).mockReturnValue({
    mutate: setDepartment,
  });
  (trpc.food.rename.useMutation as unknown as Mock).mockReturnValue({
    mutateAsync: rename,
    isPending: false,
  });
  (trpc.food.merge.useMutation as unknown as Mock).mockReturnValue({
    mutateAsync: merge,
    isPending: false,
  });
  (trpc.food.remove.useMutation as unknown as Mock).mockReturnValue({
    mutateAsync: remove,
    isPending: false,
  });
  removeUnused = vi.fn();
  (trpc.food.removeUnused.useMutation as unknown as Mock).mockReturnValue({
    mutate: removeUnused,
    isPending: false,
  });
  (trpc.useUtils as unknown as Mock).mockReturnValue({
    food: { all: { invalidate: vi.fn() } },
    shoppingList: { get: { invalidate: vi.fn() } },
  });
});
afterEach(cleanup);

function rowOf(name: string) {
  // The name label, not the same words as an option in an open editor's merge list.
  const label = screen.getAllByText(name).find((el) => el.tagName === 'SPAN');
  return label!.closest('li')!;
}

describe('Foods', () => {
  it('adds stores, orders them, and removes one only after a second tap (D69)', () => {
    const add = vi.fn();
    const move = vi.fn();
    const remove = vi.fn();
    (trpc.store.list.useQuery as unknown as Mock).mockReturnValue({
      data: [
        { id: 's1', name: 'Fresh Market', position: 0 },
        { id: 's2', name: 'Big Box', position: 1 },
      ],
    });
    (trpc.store.add.useMutation as unknown as Mock).mockReturnValue({ mutate: add });
    (trpc.store.move.useMutation as unknown as Mock).mockReturnValue({ mutate: move });
    (trpc.store.remove.useMutation as unknown as Mock).mockReturnValue({ mutate: remove });
    (trpc.useUtils as unknown as Mock).mockReturnValue({
      food: { all: { invalidate: vi.fn() } },
      store: { list: { invalidate: vi.fn() } },
      shoppingList: { get: { invalidate: vi.fn() } },
    });
    render(<Foods />);
    expect(screen.getByRole('button', { name: 'Move Fresh Market earlier' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Big Box earlier' }));
    expect(move).toHaveBeenCalledWith({ id: 's2', direction: 'up' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Big Box…' }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Big Box: its foods go to any store' }),
    );
    expect(remove).toHaveBeenCalledWith({ id: 's2' });
    // A name already used is not sent.
    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'big box' } });
    expect(screen.getByRole('button', { name: 'Add store' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Corner Shop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add store' }));
    expect(add).toHaveBeenCalledWith({ name: 'Corner Shop' }, expect.anything());
    // Runs of spaces count as one, as the server counts them.
    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Big   Box' } });
    expect(screen.getByRole('button', { name: 'Add store' })).toBeDisabled();
  });

  it('renames a store in place', () => {
    const rename = vi.fn();
    (trpc.store.list.useQuery as unknown as Mock).mockReturnValue({
      data: [{ id: 's1', name: 'Fresh Markt', position: 0 }],
    });
    (trpc.store.rename.useMutation as unknown as Mock).mockReturnValue({ mutate: rename });
    render(<Foods />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Fresh Markt' }));
    fireEvent.change(screen.getByLabelText('New name for Fresh Markt'), {
      target: { value: 'Fresh Market' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(rename).toHaveBeenCalledWith({ id: 's1', name: 'Fresh Market' }, expect.anything());
  });

  it('sets a food’s usual store and brand (D69)', () => {
    const setStore = vi.fn();
    const setBrand = vi.fn();
    (trpc.store.list.useQuery as unknown as Mock).mockReturnValue({
      data: [{ id: 's1', name: 'Fresh Market', position: 0 }],
    });
    (trpc.food.setStore.useMutation as unknown as Mock).mockReturnValue({ mutate: setStore });
    (trpc.food.setBrand.useMutation as unknown as Mock).mockReturnValue({ mutate: setBrand });
    render(<Foods />);
    fireEvent.click(within(rowOf('green onions')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Usual store'), { target: { value: 's1' } });
    expect(setStore).toHaveBeenCalledWith({ id: 'f1', storeId: 's1' });
    fireEvent.change(screen.getByLabelText('Preferred brand'), { target: { value: ' Kerry ' } });
    fireEvent.click(screen.getByLabelText('Only this brand'));
    fireEvent.click(screen.getByRole('button', { name: 'Save brand' }));
    expect(setBrand).toHaveBeenCalledWith({ id: 'f1', brand: 'Kerry', brandOnly: true });
  });

  it('shows a food’s label checks and removes one (D80)', () => {
    const forget = vi.fn();
    (trpc.allergen.setLabelCheck.useMutation as unknown as Mock).mockReturnValue({
      mutate: forget,
      isPending: false,
    });
    (trpc.food.all.useQuery as unknown as Mock).mockReturnValue({
      data: [
        { ...FOODS[0], labelChecks: [{ allergenId: 'a1', label: 'Corn' }] },
        ...FOODS.slice(1),
      ],
      isLoading: false,
    });
    render(<Foods />);
    const row = rowOf('green onions');
    expect(within(row).getByText(/Check label: corn/)).toBeInTheDocument();
    // One tap only asks; Keep leaves it; Remove then removes.
    fireEvent.click(
      within(row).getByRole('button', { name: 'Remove the corn label check from green onions' }),
    );
    expect(forget).not.toHaveBeenCalled();
    fireEvent.click(
      within(row).getByRole('button', { name: 'Keep checking the green onions label for corn' }),
    );
    fireEvent.click(
      within(row).getByRole('button', { name: 'Remove the corn label check from green onions' }),
    );
    fireEvent.click(
      within(row).getByRole('button', {
        name: 'Remove: stop checking the green onions label for corn',
      }),
    );
    expect(forget).toHaveBeenCalledWith({ foodId: 'f1', allergenId: 'a1', on: false });
    expect(within(rowOf('scallions')).queryByText(/Check label/)).not.toBeInTheDocument();
  });

  it('lists every food with its uses and says how many have no department', () => {
    render(<Foods />);
    expect(within(rowOf('green onions')).getByText('3 recipe lines')).toBeInTheDocument();
    expect(within(rowOf('old thing')).getByText('unused')).toBeInTheDocument();
    expect(screen.getByText(/2 foods have no department/)).toBeInTheDocument();
  });

  it('files a food under a department, or back under Other', () => {
    render(<Foods />);
    fireEvent.change(screen.getByLabelText('Department for scallions'), {
      target: { value: 'Produce' },
    });
    expect(setDepartment).toHaveBeenCalledWith({ id: 'f2', department: 'Produce' });
    fireEvent.change(screen.getByLabelText('Department for green onions'), {
      target: { value: '' },
    });
    expect(setDepartment).toHaveBeenCalledWith({ id: 'f1', department: null });
  });

  it('marks a food as always have (D65)', () => {
    const mark = vi.fn();
    (trpc.food.setAlwaysHave.useMutation as unknown as Mock).mockReturnValue({ mutate: mark });
    render(<Foods />);
    fireEvent.click(screen.getByLabelText('Always have scallions'));
    expect(mark).toHaveBeenCalledWith({ id: 'f2', alwaysHave: true });
  });

  it('unmarks a food that was always have', () => {
    const mark = vi.fn();
    (trpc.food.setAlwaysHave.useMutation as unknown as Mock).mockReturnValue({ mutate: mark });
    (trpc.food.all.useQuery as unknown as Mock).mockReturnValue({
      data: [
        {
          id: 'f9',
          name: 'salt',
          normalizedName: 'salt',
          department: 'Pantry',
          alwaysHave: true,
          needNext: false,
          uses: 4,
        },
      ],
      isLoading: false,
      isError: false,
    });
    render(<Foods />);
    fireEvent.click(screen.getByLabelText('Always have salt'));
    expect(mark).toHaveBeenCalledWith({ id: 'f9', alwaysHave: false });
  });

  it('sets how the store sells a food (D77)', () => {
    const save = vi.fn();
    (trpc.food.setBuyUnit.useMutation as unknown as Mock).mockReturnValue({
      mutate: save,
      isPending: false,
      isError: false,
    });
    render(<Foods />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]!);
    fireEvent.change(screen.getByLabelText('Buy it by'), { target: { value: 'bunch' } });
    fireEvent.change(screen.getByLabelText('One bunch holds'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Measured in'), { target: { value: 'cup' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledWith({
      id: 'f2',
      buyUnit: { unit: 'bunch', size: 1.5, of: 'cup' },
    });
  });

  it('marks Hearth’s suggestion as unsaved, and keeps a unit from being measured in itself', () => {
    const save = vi.fn();
    (trpc.food.setBuyUnit.useMutation as unknown as Mock).mockReturnValue({
      mutate: save,
      isPending: false,
      isError: false,
    });
    (trpc.food.all.useQuery as unknown as Mock).mockReturnValue({
      data: [
        {
          id: 'f9',
          name: 'eggs',
          normalizedName: 'egg',
          department: 'Dairy',
          alwaysHave: false,
          needNext: false,
          buyUnit: null,
          uses: 2,
        },
      ],
      isLoading: false,
      isError: false,
    });
    render(<Foods />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Buy it by')).toHaveValue('dozen');
    expect(screen.getByText('Suggested by Hearth. Save to use it.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Measured in'), { target: { value: 'jar' } });
    fireEvent.change(screen.getByLabelText('Buy it by'), { target: { value: 'jar' } });
    expect(screen.getByLabelText('Measured in')).toHaveValue('');

    fireEvent.change(screen.getByLabelText('One jar holds'), { target: { value: '20000' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('suggests merging foods that look alike, and remembers a no (D78)', () => {
    const merge = vi.fn();
    const dismiss = vi.fn();
    (trpc.food.merge.useMutation as unknown as Mock).mockReturnValue({
      mutate: merge,
      isPending: false,
    });
    (trpc.food.dismissMerge.useMutation as unknown as Mock).mockReturnValue({
      mutate: dismiss,
      isPending: false,
    });
    (trpc.food.mergeSuggestions.useQuery as unknown as Mock).mockReturnValue({
      data: [
        {
          from: { id: 'f2', name: 'scallions', uses: 2 },
          into: { id: 'f1', name: 'green onions', uses: 3 },
        },
      ],
    });
    render(<Foods />);
    const section = screen.getByRole('region', { name: 'Looks like one food' });
    expect(section).toHaveTextContent('Merge scallions into green onions?');
    // A merge can't be undone, so it says what happens and asks once more.
    fireEvent.click(
      within(section).getByRole('button', { name: 'Merge scallions into green onions' }),
    );
    expect(merge).not.toHaveBeenCalled();
    expect(section).toHaveTextContent('This can’t be undone.');
    fireEvent.click(within(section).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(
      within(section).getByRole('button', { name: 'Merge scallions into green onions' }),
    );
    fireEvent.click(within(section).getByRole('button', { name: 'Merge them' }));
    expect(merge).toHaveBeenCalledWith({ fromId: 'f2', intoId: 'f1' }, expect.anything());
    fireEvent.click(within(section).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(
      within(section).getByRole('button', { name: 'Not the same: scallions and green onions' }),
    );
    expect(dismiss).toHaveBeenCalledWith({ fromId: 'f2', intoId: 'f1' }, expect.anything());
  });

  it('adds and removes the household’s brand names', () => {
    const add = vi.fn();
    const remove = vi.fn();
    (trpc.food.addBrand.useMutation as unknown as Mock).mockReturnValue({
      mutate: add,
      isPending: false,
    });
    (trpc.food.removeBrand.useMutation as unknown as Mock).mockReturnValue({
      mutate: remove,
      isPending: false,
    });
    (trpc.food.brands.useQuery as unknown as Mock).mockReturnValue({
      data: [{ id: 'b1', name: 'Acme Farms' }],
    });
    render(<Foods />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Acme Farms' }));
    expect(remove).toHaveBeenCalledWith({ id: 'b1' });
    fireEvent.change(screen.getByLabelText('Add a brand'), { target: { value: ' Hill Dairy ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(add).toHaveBeenCalledWith({ name: 'Hill Dairy' }, expect.anything());
    // One Hearth already knows is not added again, and says so.
    add.mockClear();
    fireEvent.change(screen.getByLabelText('Add a brand'), { target: { value: 'Kerrygold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(add).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Hearth already knows Kerrygold.');
  });

  it('filters by name', () => {
    render(<Foods />);
    fireEvent.change(screen.getByLabelText('Find a food'), { target: { value: 'scal' } });
    expect(screen.queryByText('green onions')).not.toBeInTheDocument();
    expect(screen.getByText('scallions')).toBeInTheDocument();
  });

  it('merges one food into another', async () => {
    render(<Foods />);
    fireEvent.click(within(rowOf('scallions')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Merge into'), { target: { value: 'f1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(merge).toHaveBeenCalledWith({ fromId: 'f2', intoId: 'f1' }));
  });

  it('turns a rename onto a taken name into an offer to merge', async () => {
    rename.mockRejectedValue({ message: FOOD_NAME_TAKEN_MESSAGE });
    render(<Foods />);
    fireEvent.click(within(rowOf('scallions')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Green Onions' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('status')).toHaveTextContent(FOOD_NAME_TAKEN_MESSAGE);
    expect(screen.getByLabelText('Merge into')).toHaveValue('f1');
  });

  it('offers delete only for a food nothing uses', async () => {
    render(<Foods />);
    fireEvent.click(within(rowOf('scallions')).getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    fireEvent.click(within(rowOf('old thing')).getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete this unused food' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ id: 'f3' }));
  });

  it('clears out every unused food in one go', () => {
    render(<Foods />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove 1 unused food' }));
    expect(removeUnused).toHaveBeenCalled();
  });
});
