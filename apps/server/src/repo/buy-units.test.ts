import { describe, it, expect, beforeEach } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { food } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe } from './recipes';
import { listFoods, setBuyUnit } from './foods';
import { addManualItem, addRecipeToList, getActiveList } from './shopping';

async function foodNamed(householdId: string, name: string) {
  const row = (await listFoods(householdId)).find((f) => f.normalizedName === name);
  if (!row) throw new Error(`no food ${name}`);
  return row;
}

describe('buy units (D77)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('gives a well-known food its usual buy unit when it is created', async () => {
    const a = await createHousehold();
    await createRecipe(a, {
      title: 'Omelette',
      servings: 1,
      ingredientLines: ['3 eggs', '1 cup rice'],
    });
    expect((await foodNamed(a, 'egg')).buyUnit).toEqual({ unit: 'dozen', size: 12, of: null });
    expect((await foodNamed(a, 'rice')).buyUnit).toBeNull();
  });

  it('keeps list amounts in recipe units and carries the buy unit with each item', async () => {
    const a = await createHousehold();
    const { id } = await createRecipe(a, {
      title: 'Toast',
      servings: 1,
      ingredientLines: ['2 cloves garlic', '1 tbsp butter'],
    });
    await addRecipeToList(a, id, 1);
    const list = await addRecipeToList(a, id, 1);
    const garlic = list.items.find((i) => i.name === 'garlic')!;
    // Summed in cloves on the list; the client shows that as heads.
    expect(garlic).toMatchObject({ quantity: 4, unit: 'clove' });
    expect(garlic.buyUnit).toEqual({ unit: 'head', size: 10, of: 'clove' });
    const typed = await addManualItem(a, 'paper towels');
    expect((await getActiveList(a)).items.find((i) => i.id === typed.id)?.buyUnit).toBeNull();
  });

  it('sets and clears a buy unit', async () => {
    const a = await createHousehold();
    await createRecipe(a, { title: 'Rice', servings: 1, ingredientLines: ['1 cup rice'] });
    const rice = await foodNamed(a, 'rice');
    await setBuyUnit(a, rice.id, { unit: 'bag', size: 10, of: 'cup' });
    expect((await foodNamed(a, 'rice')).buyUnit).toEqual({ unit: 'bag', size: 10, of: 'cup' });
    await setBuyUnit(a, rice.id, null);
    expect((await foodNamed(a, 'rice')).buyUnit).toBeNull();
  });

  it('refuses a buy unit with no size, in the database', async () => {
    const a = await createHousehold();
    await createRecipe(a, { title: 'Rice', servings: 1, ingredientLines: ['1 cup rice'] });
    const rice = await foodNamed(a, 'rice');
    await expect(
      withHousehold(a, (tx) =>
        tx
          .update(food)
          .set({ buyUnit: 'bag', buyUnitSize: sql`0` })
          .where(eq(food.id, rice.id)),
      ),
    ).rejects.toThrow();
  });

  it('household B cannot set household A’s buy unit', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await createRecipe(a, { title: 'Rice', servings: 1, ingredientLines: ['1 cup rice'] });
    const rice = await foodNamed(a, 'rice');
    await expect(
      setBuyUnit(b, rice.id, { unit: 'bag', size: 10, of: 'cup' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await foodNamed(a, 'rice')).buyUnit).toBeNull();
  });
});
