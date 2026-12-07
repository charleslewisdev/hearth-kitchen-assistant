import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap, slotOf } from '../../test/factories';
import { shoppingListItemSource } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe, deleteRecipe } from './recipes';
import { addRecipeToList, getActiveList, setItemAmount } from './shopping';
import { addEntry, buildListFromToday, syncListServings, updateEntry } from './plan';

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

  it('nets out a servings change that took some off', async () => {
    const a = await createHousehold();
    const { soup } = await twoRecipes(a);
    const entry = await addEntry(a, {
      date: SUN,
      slotId: await slotOf(a, 'dinner'),
      recipeId: soup.id,
      servings: 4,
    });
    await buildListFromToday(a, SUN);
    let broth = (await getActiveList(a)).items.find((i) => i.name === 'broth')!;
    expect(broth.shares).toEqual([
      { recipeId: soup.id, title: 'Bean soup', quantity: 4, unit: 'cup' },
    ]);

    await updateEntry(a, entry.id, { servings: 2 });
    await syncListServings(a, entry.id, 'update');
    broth = (await getActiveList(a)).items.find((i) => i.name === 'broth')!;
    expect(broth.quantity).toBe(2);
    expect(broth.shares).toEqual([
      { recipeId: soup.id, title: 'Bean soup', quantity: 2, unit: 'cup' },
    ]);
  });

  it('nets a cut in the recipe’s own unit when the line merged into another', async () => {
    const a = await createHousehold();
    const soup = await createRecipe(a, {
      title: 'Bean soup',
      servings: 2,
      ingredientLines: ['4 tbsp flour'],
    });
    const stew = await createRecipe(a, {
      title: 'Root stew',
      servings: 1,
      ingredientLines: ['1 cup flour'],
    });
    const entry = await addEntry(a, {
      date: SUN,
      slotId: await slotOf(a, 'dinner'),
      recipeId: soup.id,
      servings: 2,
    });
    await buildListFromToday(a, SUN);
    await addRecipeToList(a, stew.id, 1);
    await updateEntry(a, entry.id, { servings: 1 });
    await syncListServings(a, entry.id, 'update');
    const flour = (await getActiveList(a)).items.find((i) => i.name === 'flour')!;
    expect(flour).toMatchObject({ quantity: 1.125, unit: 'cup' });
    expect(flour.shares).toEqual([
      { recipeId: soup.id, title: 'Bean soup', quantity: 2, unit: 'tbsp' },
      { recipeId: stew.id, title: 'Root stew', quantity: 1, unit: 'cup' },
    ]);
  });

  it('keeps each linked recipe’s share through a servings change', async () => {
    const a = await createHousehold();
    await createRecipe(a, { title: 'Dough', servings: 1, ingredientLines: ['1 cup flour'] });
    await createRecipe(a, { title: 'Roux', servings: 1, ingredientLines: ['2 cups flour'] });
    const pie = await createRecipe(a, {
      title: 'Pot pie',
      servings: 2,
      ingredientLines: ['1 [[Dough]]', '1 [[Roux]]'],
    });
    const entry = await addEntry(a, {
      date: SUN,
      slotId: await slotOf(a, 'dinner'),
      recipeId: pie.id,
      servings: 2,
    });
    await buildListFromToday(a, SUN);
    await updateEntry(a, entry.id, { servings: 1 });
    await syncListServings(a, entry.id, 'update');
    const flour = (await getActiveList(a)).items.find((i) => i.name === 'flour')!;
    expect(flour.quantity).toBe(1.5);
    expect(flour.shares.map((s) => [s.title, s.quantity])).toEqual([
      ['Dough', 0.5],
      ['Roux', 1],
    ]);
  });

  it('moves the shares when a unit change merges two lines', async () => {
    const a = await createHousehold();
    const pie = await createRecipe(a, {
      title: 'Pot pie',
      servings: 1,
      ingredientLines: ['3 leeks'],
    });
    const gratin = await createRecipe(a, {
      title: 'Gratin',
      servings: 1,
      ingredientLines: ['1 lb leeks'],
    });
    await addRecipeToList(a, pie.id, 1);
    const both = await addRecipeToList(a, gratin.id, 1);
    const counted = both.items.find((i) => i.name === 'leeks' && i.unit === null)!;
    const byWeight = both.items.find((i) => i.name === 'leeks' && i.unit === 'lb')!;
    // The cook says the 3 leeks are a pound: that line merges into the pound line.
    const into = await setItemAmount(
      a,
      counted.id,
      { quantity: 1, unit: 'lb' },
      { quantity: counted.quantity, unit: counted.unit },
    );
    expect(into).toMatchObject({ id: byWeight.id, quantity: 2, unit: 'lb' });
    const after = (await getActiveList(a)).items.filter((i) => i.name === 'leeks');
    expect(after).toHaveLength(1);
    expect(after[0]!.shares.map((s) => s.title)).toEqual(['Gratin', 'Pot pie']);
  });

  it('keeps what each recipe needs when the cook edits the line’s amount', async () => {
    const a = await createHousehold();
    const { soup, stew } = await twoRecipes(a);
    await addRecipeToList(a, soup.id, 2);
    const list = await addRecipeToList(a, stew.id, 2);
    const broth = list.items.find((i) => i.name === 'broth')!;
    await setItemAmount(a, broth.id, { quantity: 5, unit: 'cup' }, { quantity: 3, unit: 'cup' });
    const after = (await getActiveList(a)).items.find((i) => i.id === broth.id)!;
    expect(after.quantity).toBe(5);
    expect(after.shares.map((s) => s.quantity)).toEqual([2, 1]);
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

  it('household B sees none of household A’s shares, and cannot write one for A', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const { soup } = await twoRecipes(a);
    const aList = await addRecipeToList(a, soup.id, 2);
    const aBroth = aList.items.find((i) => i.name === 'broth')!;
    const bSoup = await createRecipe(b, {
      title: 'Other soup',
      servings: 2,
      ingredientLines: ['2 cups broth'],
    });
    const bBroth = (await addRecipeToList(b, bSoup.id, 2)).items.find((i) => i.name === 'broth')!;
    expect(bBroth.shares.map((s) => s.title)).toEqual(['Other soup']);

    const raw = await withHousehold(b, (tx) =>
      tx.select().from(shoppingListItemSource).where(eq(shoppingListItemSource.householdId, a)),
    );
    expect(raw).toEqual([]);
    await expect(
      withHousehold(b, (tx) =>
        tx.insert(shoppingListItemSource).values({
          householdId: a,
          itemId: aBroth.id,
          recipeId: soup.id,
          quantity: '1',
          unit: 'cup',
        }),
      ),
    ).rejects.toThrow();
  });
});
