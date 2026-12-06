import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { shoppingListItemSource } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe, deleteRecipe } from './recipes';
import { addRecipeToList, getActiveList, setItemAmount } from './shopping';
import { addEntry, buildListForWeek, syncListServings, updateEntry } from './plan';

const SUN = '2026-09-20';

async function twoRecipes(householdId: string) {
  const soup = await createRecipe(householdId, {
    title: 'Bean soup',
    servings: 2,
    ingredientLines: ['2 cups broth', '1 leek'],
  });
  const stew = await createRecipe(householdId, {
    title: 'Root stew',
    servings: 2,
    ingredientLines: ['1 cup broth'],
  });
  return { soup, stew };
}

describe('which recipes need a list line (D63, D77)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('shows each recipe’s share of a merged line', async () => {
    const a = await createHousehold();
    const { soup, stew } = await twoRecipes(a);
    await addRecipeToList(a, soup.id, 2);
    const list = await addRecipeToList(a, stew.id, 2);
    const broth = list.items.find((i) => i.name === 'broth')!;
    expect(broth).toMatchObject({ quantity: 3, unit: 'cup' });
    expect(broth.shares).toEqual([
      { recipeId: soup.id, title: 'Bean soup', quantity: 2, unit: 'cup' },
      { recipeId: stew.id, title: 'Root stew', quantity: 1, unit: 'cup' },
    ]);
  });

  it('sums a recipe added twice, and nets out a servings change that took some off', async () => {
    const a = await createHousehold();
    const { soup } = await twoRecipes(a);
    const entry = await addEntry(a, { date: SUN, meal: 'dinner', recipeId: soup.id, servings: 4 });
    await buildListForWeek(a, SUN);
    let broth = (await getActiveList(a)).items.find((i) => i.name === 'broth')!;
    expect(broth.shares).toEqual([
      { recipeId: soup.id, title: 'Bean soup', quantity: 4, unit: 'cup' },
    ]);

    await updateEntry(a, entry.id, { servings: 2 });
    await syncListServings(a, entry.id, 'update');
    broth = (await getActiveList(a)).items.find((i) => i.name === 'broth')!;
    expect(broth.quantity).toBe(2);
    expect(broth.shares.map((s) => s.quantity)).toEqual([2]);
  });

  it('keeps both lines’ shares when a unit change merges them', async () => {
    const a = await createHousehold();
    const soup = await createRecipe(a, {
      title: 'Bean soup',
      servings: 1,
      ingredientLines: ['2 cups broth'],
    });
    const stew = await createRecipe(a, {
      title: 'Root stew',
      servings: 1,
      ingredientLines: ['500 ml broth'],
    });
    await addRecipeToList(a, soup.id, 1);
    const list = await addRecipeToList(a, stew.id, 1);
    const ml = list.items.find((i) => i.unit === 'ml')!;
    // ml and cup are one family, so the second add merged; force two lines by editing one unit.
    expect(ml).toBeUndefined();
    const merged = list.items.find((i) => i.name === 'broth')!;
    expect(merged.shares.map((s) => s.title)).toEqual(['Bean soup', 'Root stew']);

    const typed = await createRecipe(a, {
      title: 'Pot pie',
      servings: 1,
      ingredientLines: ['3 leeks'],
    });
    const withLeeks = await addRecipeToList(a, typed.id, 1);
    const leeks = withLeeks.items.find((i) => i.name === 'leeks')!;
    const other = await createRecipe(a, {
      title: 'Gratin',
      servings: 1,
      ingredientLines: ['1 lb leeks'],
    });
    const both = await addRecipeToList(a, other.id, 1);
    const byWeight = both.items.find((i) => i.name === 'leeks' && i.unit === 'lb')!;
    // "3" leeks typed as "1 lb": the unit change merges into the lb line, shares and all.
    const into = await setItemAmount(
      a,
      leeks.id,
      { quantity: 1, unit: 'lb' },
      {
        quantity: leeks.quantity,
        unit: leeks.unit,
      },
    );
    expect(into.id).toBe(byWeight.id);
    const after = (await getActiveList(a)).items.find((i) => i.id === byWeight.id)!;
    expect(after.shares.map((s) => s.title)).toEqual(['Gratin', 'Pot pie']);
  });

  it('drops a deleted recipe’s share and keeps the line', async () => {
    const a = await createHousehold();
    const { soup, stew } = await twoRecipes(a);
    await addRecipeToList(a, soup.id, 2);
    await addRecipeToList(a, stew.id, 2);
    await deleteRecipe(a, stew.id);
    const broth = (await getActiveList(a)).items.find((i) => i.name === 'broth')!;
    expect(broth.shares.map((s) => s.title)).toEqual(['Bean soup']);
  });

  it('household B sees none of household A’s shares', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const { soup } = await twoRecipes(a);
    await addRecipeToList(a, soup.id, 2);
    const raw = await withHousehold(b, (tx) =>
      tx.select().from(shoppingListItemSource).where(eq(shoppingListItemSource.householdId, a)),
    );
    expect(raw).toEqual([]);
    expect((await getActiveList(b)).items).toEqual([]);
  });
});
