import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Plan, builtMessage, localToday } from './Plan';
import { trpc } from '../lib/trpc';

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(),
    plan: {
      week: { useQuery: vi.fn() },
      toBuild: { useQuery: vi.fn() },
      add: { useMutation: vi.fn() },
      update: { useMutation: vi.fn() },
      remove: { useMutation: vi.fn() },
      buildList: { useMutation: vi.fn() },
      syncListServings: { useMutation: vi.fn() },
      setAllergensChecked: { useMutation: vi.fn() },
      replaceRecipe: { useMutation: vi.fn() },
      swapLines: { useQuery: vi.fn() },
      setSwap: { useMutation: vi.fn() },
    },
    allergen: {
      allergenFreeRecipes: { useQuery: vi.fn() },
      labelFoods: { useQuery: vi.fn() },
      setLabelCheck: { useMutation: vi.fn() },
    },
    recipe: { list: { useQuery: vi.fn() } },
    shoppingList: { get: { useQuery: vi.fn() } },
    food: {
      starterStaples: { useQuery: vi.fn() },
      answerStarterStaples: { useMutation: vi.fn() },
    },
    cookLog: {
      add: { useMutation: vi.fn() },
      update: { useMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })) },
    },
    recipeFile: { upload: { useMutation: vi.fn(() => ({ mutateAsync: vi.fn() })) } },
  },
}));

const useWeek = trpc.plan.week.useQuery as unknown as Mock;
const useToBuild = trpc.plan.toBuild.useQuery as unknown as Mock;
const useAdd = trpc.plan.add.useMutation as unknown as Mock;
const useUpdate = trpc.plan.update.useMutation as unknown as Mock;
const useRemove = trpc.plan.remove.useMutation as unknown as Mock;
const useBuild = trpc.plan.buildList.useMutation as unknown as Mock;
const useSync = trpc.plan.syncListServings.useMutation as unknown as Mock;
const useChecked = trpc.plan.setAllergensChecked.useMutation as unknown as Mock;
const useFree = trpc.allergen.allergenFreeRecipes.useQuery as unknown as Mock;
const useReplace = trpc.plan.replaceRecipe.useMutation as unknown as Mock;
const useLabelFoods = trpc.allergen.labelFoods.useQuery as unknown as Mock;
const useSetLabel = trpc.allergen.setLabelCheck.useMutation as unknown as Mock;
const useSwapLines = trpc.plan.swapLines.useQuery as unknown as Mock;
const useSetSwap = trpc.plan.setSwap.useMutation as unknown as Mock;
const useRecipes = trpc.recipe.list.useQuery as unknown as Mock;
const useUtils = trpc.useUtils as unknown as Mock;
const useList = trpc.shoppingList.get.useQuery as unknown as Mock;
const useStarter = trpc.food.starterStaples.useQuery as unknown as Mock;
const useAnswer = trpc.food.answerStarterStaples.useMutation as unknown as Mock;

let addMutate: Mock;
let updateMutate: Mock;
let removeMutate: Mock;
let buildMutate: Mock;
let syncMutate: Mock;
let checkedMutate: Mock;
let replaceMutate: Mock;

const START = '2026-09-20';

function entry(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    date: '2026-09-22',
    slotId: 's-dinner',
    servings: 4,
    onList: false,
    listServings: null,
    recipe: { id: 'r1', slug: 'soup', title: 'Tomato Soup', servings: 4 },
    allergens: [],
    ...over,
  };
}

// `allergen.allergenFreeRecipes` states: still checking, failed, and a fresh answer.
function checking(over: Record<string, unknown> = {}) {
  return {
    data: undefined,
    isSuccess: false,
    isError: false,
    isFetching: true,
    isFetchedAfterMount: false,
    refetch: vi.fn(),
    ...over,
  };
}
function freeAnswer(ids: string[], unchecked = false) {
  return {
    data: { ids, unchecked },
    isSuccess: true,
    isError: false,
    isFetching: false,
    isFetchedAfterMount: true,
    refetch: vi.fn(),
  };
}

// The four slots every household starts with (D67).
const SLOTS = ['Breakfast', 'Lunch', 'Snack', 'Dinner'].map((name) => ({
  id: `s-${name.toLowerCase()}`,
  name,
  position: 0,
  hidden: false,
  suggestedTypes: [name.toLowerCase()],
}));

function mockWeek(entries: unknown[], slots: unknown[] = SLOTS) {
  useWeek.mockReturnValue({
    data: { start: START, weekStart: 0, slots, entries },
    isLoading: false,
    isError: false,
  });
}

beforeEach(() => {
  addMutate = vi.fn();
  updateMutate = vi.fn();
  removeMutate = vi.fn();
  buildMutate = vi.fn();
  syncMutate = vi.fn();
  useSync.mockReturnValue({ mutate: syncMutate, isPending: false });
  checkedMutate = vi.fn();
  useChecked.mockReturnValue({ mutate: checkedMutate, isPending: false });
  useFree.mockReturnValue(checking());
  replaceMutate = vi.fn();
  useReplace.mockReturnValue({ mutate: replaceMutate, isPending: false, isError: false });
  useLabelFoods.mockReturnValue({ data: undefined, isLoading: true, isError: false });
  useSetLabel.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false });
  useSwapLines.mockReturnValue({ data: undefined, isLoading: true, isError: false });
  useSetSwap.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false });
  useAdd.mockReturnValue({ mutate: addMutate, isPending: false, isError: false });
  useUpdate.mockReturnValue({ mutate: updateMutate, isPending: false });
  useRemove.mockReturnValue({ mutate: removeMutate, isPending: false });
  useBuild.mockReturnValue({ mutate: buildMutate, isPending: false });
  useToBuild.mockReturnValue({ data: { toAdd: 1, skipped: 0 } });
  useList.mockReturnValue({ data: { runningLow: [] } });
  useStarter.mockReturnValue({ data: { offered: true, foods: [] }, isPending: false });
  useAnswer.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false });
  useRecipes.mockReturnValue({
    data: [{ id: 'r2', title: 'Pilaf', slug: 'pilaf', servings: 6 }],
    isLoading: false,
  });
  useUtils.mockReturnValue({
    plan: { week: { invalidate: vi.fn() }, toBuild: { invalidate: vi.fn() } },
    shoppingList: { get: { invalidate: vi.fn() } },
  });
});

afterEach(cleanup);

function renderPlan() {
  return render(
    <MemoryRouter>
      <Plan />
    </MemoryRouter>,
  );
}

describe('localToday', () => {
  it('formats the local calendar day', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('Plan', () => {
  it('shows seven days, each empty meal as one small add button', () => {
    mockWeek([]);
    renderPlan();
    expect(screen.getAllByRole('article')).toHaveLength(7);
    // An empty week has no meal rows at all, only the pills to fill them.
    expect(screen.queryByRole('heading', { name: 'Dinner' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Add to \w+ Dinner$/ })).toHaveLength(7);
    expect(screen.getByRole('button', { name: 'Add to Tuesday Breakfast' })).toHaveTextContent(
      '+ Breakfast',
    );
  });

  it('gives a planned meal its own row and leaves the others as pills', () => {
    mockWeek([entry()]);
    renderPlan();
    const tuesday = screen.getByRole('article', { name: /September 22/ });
    expect(within(tuesday).getByRole('heading', { name: 'Dinner' })).toBeInTheDocument();
    expect(within(tuesday).queryByRole('heading', { name: 'Lunch' })).not.toBeInTheDocument();
    // Dinner's add button is the row's "+ Add"; breakfast and lunch are pills.
    expect(
      within(tuesday).getByRole('button', { name: 'Add to Tuesday Dinner' }),
    ).toHaveTextContent('+ Add');
    expect(within(tuesday).getByRole('button', { name: 'Add to Tuesday Lunch' })).toHaveTextContent(
      '+ Lunch',
    );
  });

  it('puts an entry in its day and meal', () => {
    mockWeek([entry()]);
    renderPlan();
    const tuesday = screen.getByRole('article', { name: /September 22/ });
    expect(within(tuesday).getByRole('link', { name: 'Tomato Soup' })).toHaveAttribute(
      'href',
      '/recipes/soup',
    );
    const monday = screen.getByRole('article', { name: /September 21/ });
    expect(within(monday).queryByText('Tomato Soup')).not.toBeInTheDocument();
  });

  it('changes servings and removes', () => {
    mockWeek([entry()]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'More servings of Tomato Soup' }));
    expect(updateMutate).toHaveBeenCalledWith({ id: 'e1', servings: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tomato Soup' }));
    expect(removeMutate).toHaveBeenCalledWith({ id: 'e1' });
  });

  it('adds a recipe through the picker with its own servings as the default', () => {
    mockWeek([]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Wednesday Lunch' }));
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getByRole('button', { name: /Pilaf/ }));
    expect(within(sheet).getByLabelText('Servings')).toHaveValue(6);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to plan' }));
    expect(addMutate).toHaveBeenCalledWith({
      date: '2026-09-23',
      slotId: 's-lunch',
      recipeId: 'r2',
      servings: 6,
    });
  });

  it('builds from today, counting unlisted meals in any week (D76)', () => {
    mockWeek([entry(), entry({ id: 'e2', onList: true })]);
    useToBuild.mockReturnValue({ data: { toAdd: 3, skipped: 0 } });
    renderPlan();
    expect(useToBuild).toHaveBeenCalledWith({ today: localToday() });
    const build = screen.getByRole('button', { name: /Build shopping list \(3 from today\)/ });
    fireEvent.click(build);
    expect(buildMutate).toHaveBeenCalledWith({ today: localToday() });
  });

  it('says how many earlier meals a build left off', () => {
    expect(builtMessage({ added: 2, runningLow: 0, skipped: 1 })).toBe(
      'Added 2 meals to your list. Left off 1 earlier meal from the past week.',
    );
    expect(builtMessage({ added: 0, runningLow: 1, skipped: 3 })).toBe(
      'Added 1 thing you were low on to your list. Left off 3 earlier meals from the past week.',
    );
  });

  it('builds with no new meals when something is running low (D65)', () => {
    mockWeek([entry({ onList: true })]);
    useList.mockReturnValue({ data: { runningLow: [{ foodId: 'f1', name: 'salt' }] } });
    useToBuild.mockReturnValue({ data: { toAdd: 0, skipped: 0 } });
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: /Build shopping list/ }));
    expect(buildMutate).toHaveBeenCalledWith({ today: localToday() });
  });

  it('offers the starter staples once, before the first build, and builds after the answer', () => {
    const answer = vi.fn();
    useAnswer.mockReturnValue({ mutate: answer, isPending: false, isError: false });
    useStarter.mockReturnValue({
      isPending: false,
      data: {
        offered: false,
        foods: [
          { id: 'f1', name: 'salt' },
          { id: 'f2', name: 'olive oil' },
        ],
      },
    });
    mockWeek([entry()]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: /Build shopping list/ }));
    // Asked first: nothing is built or marked yet.
    expect(buildMutate).not.toHaveBeenCalled();
    const panel = screen.getByRole('group', { name: /always have these/ });
    fireEvent.click(within(panel).getByLabelText('olive oil'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Mark them and build' }));
    expect(answer).toHaveBeenCalledWith({ foodIds: ['f1'] });
  });

  it('closes the starter offer on Cancel without answering or building', () => {
    const answer = vi.fn();
    useAnswer.mockReturnValue({ mutate: answer, isPending: false, isError: false });
    useStarter.mockReturnValue({
      isPending: false,
      data: { offered: false, foods: [{ id: 'f1', name: 'salt' }] },
    });
    mockWeek([entry()]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: /Build shopping list/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: /always have these/ })).not.toBeInTheDocument();
    expect(answer).not.toHaveBeenCalled();
    expect(buildMutate).not.toHaveBeenCalled();
  });

  it('waits for the starter question before it builds', () => {
    useStarter.mockReturnValue({ isPending: true, data: undefined });
    mockWeek([entry()]);
    renderPlan();
    expect(screen.getByRole('button', { name: /Build shopping list/ })).toBeDisabled();
  });

  it('reads a list kept from before Running low existed', () => {
    useList.mockReturnValue({ data: { items: [] } });
    mockWeek([entry()]);
    renderPlan();
    expect(screen.getByRole('button', { name: /Build shopping list/ })).toBeEnabled();
  });

  it('says how many running-low foods a build added', () => {
    expect(builtMessage({ added: 2, runningLow: 1 })).toBe(
      'Added 2 meals and 1 thing you were low on to your list.',
    );
    expect(builtMessage({ added: 0, runningLow: 3 })).toBe(
      'Added 3 things you were low on to your list.',
    );
    expect(builtMessage({ added: 0, runningLow: 0 })).toBe(
      'Everything from today on is already on your list.',
    );
  });

  it('says a week kept from before allergy checks has not been checked', () => {
    mockWeek([entry({ allergens: undefined })]);
    renderPlan();
    expect(screen.getByRole('alert')).toHaveTextContent('before allergy checks');
  });

  it('warns on a planned meal that names a household allergen (D66)', () => {
    mockWeek([entry({ allergens: [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }] })]);
    renderPlan();
    expect(screen.getByText('Contains shellfish (shrimp)')).toBeInTheDocument();
  });

  it('folds a checked warning to one line that still names it, and opens it on a tap', () => {
    const hits = [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }];
    mockWeek([entry({ allergens: hits, allergenKey: 'k1', allergensChecked: false })]);
    const view = renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'I’ve checked Tomato Soup' }));
    expect(checkedMutate).toHaveBeenCalledWith({ id: 'e1', key: 'k1' });

    mockWeek([entry({ allergens: hits, allergenKey: 'k1', allergensChecked: true })]);
    view.rerender(
      <MemoryRouter>
        <Plan />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Contains shellfish (shrimp)')).not.toBeInTheDocument();
    const folded = screen.getByRole('button', {
      name: /You checked Tomato Soup for shellfish/,
    });
    expect(folded).toHaveTextContent('You checked this for shellfish');
    fireEvent.click(folded);
    expect(screen.getByText('Contains shellfish (shrimp)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not checked yet: Tomato Soup' }));
    expect(checkedMutate).toHaveBeenLastCalledWith({ id: 'e1', key: null });
  });

  it('offers no “I’ve checked” on a warning it cannot name, but still offers another recipe', () => {
    mockWeek([entry({ allergens: [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }] })]);
    renderPlan();
    expect(screen.queryByRole('button', { name: /I’ve checked/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Pick another recipe instead of Tomato Soup' }),
    ).toBeInTheDocument();
  });

  it('picks another recipe only from a fresh list of allergen-free ones', () => {
    mockWeek([
      entry({
        onList: true,
        allergens: [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }],
        allergenKey: 'k1',
      }),
    ]);
    useRecipes.mockReturnValue({
      data: [
        { id: 'r1', title: 'Tomato Soup', slug: 'soup', servings: 4 },
        { id: 'r2', title: 'Pilaf', slug: 'pilaf', servings: 6 },
        { id: 'r3', title: 'Shrimp Boil', slug: 'boil', servings: 4 },
        { id: 'r4', title: 'New Stew', slug: 'stew', servings: 4 },
      ],
      isLoading: false,
    });
    const rerender = (view: ReturnType<typeof renderPlan>) =>
      view.rerender(
        <MemoryRouter>
          <Plan />
        </MemoryRouter>,
      );
    // Still checking: nothing offered.
    const view = renderPlan();
    fireEvent.click(
      screen.getByRole('button', { name: 'Pick another recipe instead of Tomato Soup' }),
    );
    expect(screen.getByRole('dialog', { name: 'Instead of Tomato Soup' })).toHaveTextContent(
      'Checking your recipes for allergies',
    );
    expect(screen.queryByText('Pilaf')).not.toBeInTheDocument();

    // An answer left over from before, refetching or failed to refresh: still nothing offered.
    useFree.mockReturnValue({ ...freeAnswer(['r2', 'r4']), isFetching: true });
    rerender(view);
    expect(screen.queryByText('Pilaf')).not.toBeInTheDocument();
    const refetch = vi.fn();
    useFree.mockReturnValue({ ...freeAnswer(['r2', 'r4']), isError: true, refetch });
    rerender(view);
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t check your recipes');
    expect(screen.queryByText('Pilaf')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();

    // A fresh answer: only what it names, never the meal's own recipe, never one it did not see.
    useFree.mockReturnValue(freeAnswer(['r1', 'r2']));
    rerender(view);
    const sheet = screen.getByRole('dialog', { name: 'Instead of Tomato Soup' });
    expect(within(sheet).queryByText('Shrimp Boil')).not.toBeInTheDocument();
    expect(within(sheet).queryByText('New Stew')).not.toBeInTheDocument();
    expect(within(sheet).queryByText('Tomato Soup')).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByText('Pilaf'));
    fireEvent.click(screen.getByRole('button', { name: 'Use this instead' }));
    expect(replaceMutate).toHaveBeenCalledWith({ id: 'e1', recipeId: 'r2', servings: 6 });
    expect(addMutate).not.toHaveBeenCalled();
  });

  it('remembers to read a food’s label from the warning (D80)', () => {
    mockWeek([
      entry({
        allergens: [{ label: 'Corn', level: 'avoid', words: ['corn syrup'] }],
        allergenKey: 'k1',
      }),
    ]);
    const remember = vi.fn();
    useSetLabel.mockReturnValue({ mutate: remember, isPending: false, isError: false });
    useLabelFoods.mockReturnValue({
      data: {
        foods: [
          {
            foodId: 'f1',
            name: 'corn syrup',
            allergens: [{ allergenId: 'a1', label: 'Corn', level: 'avoid', checked: false }],
          },
          {
            foodId: 'f2',
            name: 'cornstarch',
            allergens: [{ allergenId: 'a1', label: 'Corn', level: 'avoid', checked: true }],
          },
        ],
        unmatched: ['a splash of mystery syrup'],
        unchecked: ['Nightshade'],
      },
      isLoading: false,
      isError: false,
    });
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Read the label: foods in Tomato Soup' }));
    const sheet = screen.getByRole('dialog', { name: 'Read the label: Tomato Soup' });
    expect(useLabelFoods).toHaveBeenCalledWith({ recipeId: 'r1' });
    expect(within(sheet).getByLabelText('Check the cornstarch label for corn')).toBeChecked();
    fireEvent.click(within(sheet).getByLabelText('Check the corn syrup label for corn'));
    expect(remember).toHaveBeenCalledWith({ foodId: 'f1', allergenId: 'a1', on: true });
    expect(sheet).toHaveTextContent('a splash of mystery syrup');
    // An allergen Hearth cannot look for is named, never left to read as none.
    expect(within(sheet).getByRole('alert')).toHaveTextContent('can’t look for nightshade');
  });

  it('swaps an ingredient on the meal from the warning (D81)', () => {
    mockWeek([
      entry({
        allergens: [{ label: 'Corn', level: 'avoid', words: ['cornstarch'] }],
        allergenKey: 'k1',
        swaps: [{ ingredientId: 'i2', original: '1 tsp baking powder', substitute: null }],
      }),
    ]);
    const swap = vi.fn();
    useSetSwap.mockReturnValue({ mutate: swap, isPending: false, isError: false });
    useSwapLines.mockReturnValue({
      data: {
        lines: [
          {
            ingredientId: 'i1',
            rawText: '2 tbsp cornstarch',
            allergens: [{ label: 'Corn', level: 'avoid' }],
            suggestions: ['arrowroot', 'tapioca starch'],
          },
          {
            ingredientId: 'i3',
            rawText: '1 cup corn syrup',
            allergens: [{ label: 'Corn', level: 'avoid' }],
            swap: { substitute: 'corn honey', substituteAllergens: ['Corn'] },
            suggestions: ['maple syrup'],
          },
        ],
        unchecked: [],
      },
      isLoading: false,
      isError: false,
    });
    useUtils.mockReturnValue({
      plan: {
        week: { invalidate: vi.fn() },
        toBuild: { invalidate: vi.fn() },
        swapLines: { invalidate: vi.fn() },
      },
      shoppingList: { get: { invalidate: vi.fn() } },
    });
    // The server answers: only the line being saved waited for it.
    const settle = () =>
      act(() => {
        const opts = useSetSwap.mock.calls.at(-1)![0] as {
          onSettled: (data: unknown, err: unknown, input: unknown) => unknown;
        };
        void opts.onSettled(undefined, null, swap.mock.calls.at(-1)![0]);
      });
    renderPlan();
    // The card names a swap still to pick.
    expect(screen.getByText('Pick a swap:')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Swap an ingredient in Tomato Soup' }));
    const sheet = screen.getByRole('dialog', { name: 'Swap an ingredient: Tomato Soup' });
    expect(useSwapLines).toHaveBeenCalledWith({ entryId: 'e1' });

    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Use arrowroot instead of 2 tbsp cornstarch' }),
    );
    expect(swap).toHaveBeenLastCalledWith({
      entryId: 'e1',
      ingredientId: 'i1',
      change: { substitute: 'arrowroot' },
    });
    settle();
    fireEvent.click(
      within(sheet).getByRole('button', {
        name: 'Not sure yet what to use instead of 2 tbsp cornstarch',
      }),
    );
    expect(swap).toHaveBeenLastCalledWith({
      entryId: 'e1',
      ingredientId: 'i1',
      change: { substitute: null },
    });
    settle();
    fireEvent.change(within(sheet).getByLabelText('Something else instead of 2 tbsp cornstarch'), {
      target: { value: ' potato starch ' },
    });
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Use this' })[0]!);
    expect(swap).toHaveBeenLastCalledWith({
      entryId: 'e1',
      ingredientId: 'i1',
      change: { substitute: 'potato starch' },
    });

    // A substitute that names an allergen says so, and can be taken off.
    expect(within(sheet).getByRole('alert')).toHaveTextContent('corn honey names corn too');
    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Take the swap off 1 cup corn syrup' }),
    );
    expect(swap).toHaveBeenLastCalledWith({
      entryId: 'e1',
      ingredientId: 'i3',
      change: { clear: true },
    });
  });

  it('says why nothing is offered when an allergy cannot be checked', () => {
    mockWeek([
      entry({
        allergens: [{ label: 'Retired', level: 'avoid', words: [], unchecked: true }],
        allergenKey: 'k1',
      }),
    ]);
    useFree.mockReturnValue(freeAnswer([], true));
    renderPlan();
    fireEvent.click(
      screen.getByRole('button', { name: 'Pick another recipe instead of Tomato Soup' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('can’t check for one of your allergies');
    expect(screen.queryByText('Pilaf')).not.toBeInTheDocument();
  });

  it('says when a check could not be saved, and when the warning changed meanwhile', () => {
    mockWeek([
      entry({
        allergens: [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }],
        allergenKey: 'k1',
      }),
    ]);
    const view = renderPlan();
    const options = useChecked.mock.calls.at(-1)![0] as {
      onError: (err: unknown, input: { id: string }) => void;
    };
    act(() => options.onError({ data: { code: 'CONFLICT' } }, { id: 'e1' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The warning changed');
    act(() => options.onError({ data: { code: 'INTERNAL_SERVER_ERROR' } }, { id: 'e1' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save that');
    view.unmount();
  });

  it('tells the cook the old meal’s groceries stay on the list after a swap', () => {
    mockWeek([
      entry({
        onList: true,
        allergens: [{ label: 'Shellfish', level: 'avoid', words: ['shrimp'] }],
        allergenKey: 'k1',
      }),
    ]);
    useFree.mockReturnValue(freeAnswer(['r2']));
    renderPlan();
    fireEvent.click(
      screen.getByRole('button', { name: 'Pick another recipe instead of Tomato Soup' }),
    );
    fireEvent.click(screen.getByText('Pilaf'));
    const options = useReplace.mock.calls.at(-1)![0] as { onSuccess: () => void };
    act(() => options.onSuccess());
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tomato Soup’s groceries are still on the list. Pilaf goes on with the next build.',
    );
  });

  it('shows a hidden slot only on a day that holds a meal in it (D67)', () => {
    const slots = SLOTS.map((s) => (s.name === 'Snack' ? { ...s, hidden: true } : s));
    mockWeek([entry({ slotId: 's-snack' })], slots);
    renderPlan();
    // Its meal's day shows the Snack row; no day offers a Snack pill.
    expect(screen.getByRole('group', { name: 'Tuesday Snack' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /^Add to \w+ Snack$/ })).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: 'Add to Wednesday Snack' }),
    ).not.toBeInTheDocument();
  });

  it('offers the slot’s suggested recipe types first in the picker (D67)', () => {
    mockWeek([]);
    useRecipes.mockReturnValue({
      data: [
        { id: 'r1', title: 'Pancakes', slug: 'p', servings: 4, mealTypes: ['breakfast'] },
        { id: 'r2', title: 'Pot roast', slug: 'r', servings: 6, mealTypes: ['dinner'] },
        { id: 'r3', title: 'Chili', slug: 'c', servings: 6, mealTypes: ['lunch', 'dinner'] },
      ],
      isLoading: false,
    });
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Tuesday Dinner' }));
    const sheet = screen.getByRole('dialog');
    const titles = within(sheet)
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((t) => /Pancakes|Pot roast|Chili/.test(t ?? ''))
      .map((t) => t!.replace(/serves.*/, ''));
    expect(titles).toEqual(['Pot roast', 'Chili', 'Pancakes']);
  });

  it('says when the meals to build are in another week than the one on screen', () => {
    mockWeek([entry({ onList: true })]);
    useToBuild.mockReturnValue({ data: { toAdd: 4, skipped: 0, dates: ['2026-10-01'] } });
    renderPlan();
    expect(screen.getByText(/Includes a meal on .* and later\./)).toBeInTheDocument();
  });

  it('disables build when everything is on the list', () => {
    mockWeek([entry({ onList: true })]);
    useToBuild.mockReturnValue({ data: { toAdd: 0, skipped: 0 } });
    renderPlan();
    expect(screen.getByRole('button', { name: /Build shopping list/ })).toBeDisabled();
    expect(screen.getByText('On list')).toBeInTheDocument();
  });

  it('moves an entry to another day and meal', () => {
    mockWeek([entry()]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText('Day'), { target: { value: '2026-09-24' } });
    fireEvent.change(within(sheet).getByLabelText('Meal'), { target: { value: 's-lunch' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Move' }));
    expect(updateMutate).toHaveBeenCalledWith(
      { id: 'e1', date: '2026-09-24', slotId: 's-lunch' },
      expect.anything(),
    );
  });

  it('applies a move to the cached week at once and puts it back if the server refuses', async () => {
    const cached = { start: START, weekStart: 0, entries: [entry()] };
    let data: unknown = cached;
    const week = {
      invalidate: vi.fn(),
      cancel: vi.fn(),
      getData: vi.fn(() => data),
      setData: vi.fn((_input: unknown, next: unknown) => {
        data = typeof next === 'function' ? (next as (old: unknown) => unknown)(data) : next;
      }),
    };
    useUtils.mockReturnValue({
      plan: { week, toBuild: { invalidate: vi.fn() } },
      shoppingList: { get: { invalidate: vi.fn() } },
    });
    mockWeek([entry()]);
    renderPlan();
    const options = useUpdate.mock.lastCall![0];
    const move = { id: 'e1', date: '2026-09-24', slotId: 's-lunch' };

    const context = await options.onMutate(move);
    expect(week.cancel).toHaveBeenCalled();
    expect(week.getData).toHaveBeenCalledWith({ date: localToday() });
    expect(data).toMatchObject({
      entries: [{ id: 'e1', date: '2026-09-24', slotId: 's-lunch', servings: 4, onList: false }],
    });

    options.onError(new Error('refused'), move, context);
    expect(data).toBe(cached);
    options.onSettled();
    expect(week.invalidate).toHaveBeenCalled();
  });

  it('steps to the next week', () => {
    mockWeek([]);
    renderPlan();
    fireEvent.click(screen.getByRole('button', { name: 'Next ›' }));
    expect(useWeek).toHaveBeenLastCalledWith({ date: '2026-09-27' }, expect.anything());
  });
});

describe('logging a planned meal as cooked', () => {
  afterEach(() => vi.useRealTimers());

  it('offers Cooked it on today’s and earlier meals only, pre-filled from the plan', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 23, 18, 0));
    const addLog = vi.fn().mockResolvedValue({ id: 'log1' });
    (trpc.cookLog.add.useMutation as unknown as Mock).mockReturnValue({
      mutateAsync: addLog,
      isPending: false,
    });
    useUtils.mockReturnValue({
      plan: { week: { invalidate: vi.fn() }, toBuild: { invalidate: vi.fn() } },
      shoppingList: { get: { invalidate: vi.fn() } },
      cookLog: { list: { invalidate: vi.fn() } },
      recipe: { list: { invalidate: vi.fn() }, get: { invalidate: vi.fn() } },
    });
    mockWeek([
      entry({ id: 'past', date: '2026-09-22', servings: 3 }),
      entry({
        id: 'later',
        date: '2026-09-25',
        recipe: { id: 'r3', slug: 'pilaf', title: 'Pilaf', servings: 6 },
      }),
    ]);
    renderPlan();
    expect(screen.queryByRole('button', { name: 'Cooked Pilaf' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cooked Tomato Soup' }));

    const sheet = screen.getByRole('dialog', { name: 'Cooked Tomato Soup' });
    expect(within(sheet).getByLabelText('Cooked on')).toHaveValue('2026-09-22');
    expect(within(sheet).getByLabelText('Servings')).toHaveValue(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Log it' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Logged Tomato Soup.');
    expect(addLog).toHaveBeenCalledWith(
      expect.objectContaining({ recipeId: 'r1', cookedOn: '2026-09-22', servings: 3 }),
    );
  });
});

describe('dragging a meal on a desktop', () => {
  // A wide screen with a mouse is the only setting in which entries are draggable.
  // Only this spy is restored afterwards: restoreAllMocks would also strip the implementation
  // from test-setup's own matchMedia stub, and every later test would crash on it.
  let media: { mockRestore: () => void } | undefined;
  function desktop(matches: boolean) {
    media = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
  }
  afterEach(() => media?.mockRestore());

  function drag(from: HTMLElement, to: HTMLElement) {
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => ''),
      effectAllowed: '',
      dropEffect: '',
    };
    fireEvent.dragStart(from, { dataTransfer });
    fireEvent.dragEnter(to, { dataTransfer });
    fireEvent.dragOver(to, { dataTransfer });
    fireEvent.drop(to, { dataTransfer });
    fireEvent.dragEnd(from, { dataTransfer });
  }

  const soup = () => screen.getByRole('link', { name: 'Tomato Soup' }).closest('li')!;

  it('moves a meal onto an empty meal of another day', () => {
    desktop(true);
    mockWeek([entry()]);
    renderPlan();
    expect(soup()).toHaveAttribute('draggable', 'true');
    drag(soup(), screen.getByRole('button', { name: 'Add to Thursday Lunch' }));
    expect(updateMutate).toHaveBeenCalledWith({ id: 'e1', date: '2026-09-24', slotId: 's-lunch' });
  });

  it('adds a meal dropped on a planned slot alongside what is there', () => {
    desktop(true);
    mockWeek([
      entry(),
      entry({
        id: 'e2',
        date: '2026-09-23',
        recipe: { id: 'r3', slug: 'pilaf', title: 'Pilaf', servings: 6 },
      }),
    ]);
    renderPlan();
    drag(soup(), screen.getByRole('group', { name: 'Wednesday Dinner' }));
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate).toHaveBeenCalledWith({ id: 'e1', date: '2026-09-23', slotId: 's-dinner' });
  });

  it('does nothing when a meal is dropped back on its own slot', () => {
    desktop(true);
    mockWeek([entry()]);
    renderPlan();
    drag(soup(), screen.getByRole('group', { name: 'Tuesday Dinner' }));
    expect(updateMutate).not.toHaveBeenCalled();
  });

  it('does not make meals draggable on a phone, where Move does the job', () => {
    desktop(false);
    mockWeek([entry()]);
    renderPlan();
    expect(soup()).not.toHaveAttribute('draggable', 'true');
    drag(soup(), screen.getByRole('button', { name: 'Add to Thursday Lunch' }));
    expect(updateMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Move' })).toBeInTheDocument();
  });
});

describe('servings changed after the list was built (#12)', () => {
  it('asks only when the list holds a different serving count', () => {
    mockWeek([
      entry({ id: 'e1', onList: true, servings: 4, listServings: 4 }),
      entry({ id: 'e2', slotId: 's-lunch', onList: false, servings: 6, listServings: null }),
    ]);
    renderPlan();
    expect(screen.queryByRole('button', { name: /update list/i })).not.toBeInTheDocument();
  });

  it('offers to update the list or leave it, and sends the choice', () => {
    mockWeek([entry({ onList: true, servings: 6, listServings: 4 })]);
    renderPlan();
    expect(screen.getByText(/list has amounts for 4 servings/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /update list/i }));
    expect(syncMutate).toHaveBeenCalledWith({ id: 'e1', choice: 'update' });
    fireEvent.click(screen.getByRole('button', { name: /leave it/i }));
    expect(syncMutate).toHaveBeenCalledWith({ id: 'e1', choice: 'leave' });
  });
});

describe('planner change failures', () => {
  it('says so when a move or servings change is refused', () => {
    useUpdate.mockReturnValue({ mutate: updateMutate, isPending: false, isError: true });
    mockWeek([entry()]);
    renderPlan();
    expect(screen.getByRole('alert')).toHaveTextContent(/back as it was/i);
  });

  it('says so when the list could not be updated', () => {
    useSync.mockReturnValue({ mutate: syncMutate, isPending: false, isError: true });
    mockWeek([entry({ onList: true, servings: 6, listServings: 4 })]);
    renderPlan();
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t update the shopping list/i);
  });

  it('holds the list question while a servings change is on its way', () => {
    useUpdate.mockReturnValue({ mutate: updateMutate, isPending: true });
    mockWeek([entry({ onList: true, servings: 6, listServings: 4 })]);
    renderPlan();
    expect(screen.getByRole('button', { name: /update list/i })).toBeDisabled();
  });
});
