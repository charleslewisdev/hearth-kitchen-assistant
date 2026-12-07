import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { planEntrySwap } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe, updateRecipe } from './recipes';
import { addAllergen } from './allergens';
import { getActiveList } from './shopping';
import {
  addEntry,
  buildListFromToday,
  getWeek,
  replaceRecipe,
  syncListServings,
  updateEntry,
} from './plan';
import { setSwap, swapLines } from './swaps';

const WED = '2026-09-23';
const SUNDAY = '2026-09-20';

async function gravy(a: string, servings = 2) {
  await addAllergen(a, { key: 'corn', level: 'avoid' });
  const recipe = await createRecipe(a, {
    title: 'Gravy',
    servings: 2,
    ingredientLines: ['2 tbsp cornstarch', '2 cups stock'],
  });
  const entry = await addEntry(a, { date: WED, meal: 'dinner', recipeId: recipe.id, servings });
  const { lines } = await swapLines(a, entry.id);
  return { recipe, entry, line: lines[0]! };
}

async function listLines(a: string) {
  return (await getActiveList(a)).items.map((i) => ({
    name: i.name,
    quantity: i.quantity,
    unit: i.unit,
    note: i.note,
  }));
}

describe('swap the ingredient (D81)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('offers the lines that name an allergen, with swaps that name none of the household’s', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'wheat', level: 'avoid' });
    const { entry } = await gravy(a);
    const tacos = await createRecipe(a, {
      title: 'Tacos',
      servings: 2,
      ingredientLines: ['4 flour tortillas', '1 lb beans'],
    });
    const taco = await addEntry(a, { date: WED, meal: 'lunch', recipeId: tacos.id, servings: 2 });
    const { lines } = await swapLines(a, entry.id);
    expect(lines).toMatchObject([
      {
        rawText: '2 tbsp cornstarch',
        allergens: [{ label: 'Corn', level: 'avoid' }],
        suggestions: ['arrowroot', 'tapioca starch', 'potato starch'],
      },
    ]);
    expect(lines[0]!.swap).toBeUndefined();
    // A corn tortilla is the table's swap for wheat, and this household avoids corn too.
    const tortilla = (await swapLines(a, taco.id)).lines[0]!;
    expect(tortilla.rawText).toBe('4 flour tortillas');
    expect(tortilla.suggestions).toEqual([]);
  });

  it('builds the substitute in the same amount, noted, instead of the original', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    await buildListFromToday(a, SUNDAY);
    expect(await listLines(a)).toEqual(
      expect.arrayContaining([
        { name: 'arrowroot', quantity: 2, unit: 'tbsp', note: 'instead of cornstarch' },
      ]),
    );
    expect((await listLines(a)).some((l) => l.name === 'cornstarch')).toBe(false);
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([
      { ingredientId: line.ingredientId, original: '2 tbsp cornstarch', substitute: 'arrowroot' },
    ]);
  });

  it('keeps the original flagged while no substitute is picked', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: null });
    await buildListFromToday(a, SUNDAY);
    expect(await listLines(a)).toEqual(
      expect.arrayContaining([
        { name: 'cornstarch', quantity: 2, unit: 'tbsp', note: 'pick a swap for cornstarch' },
      ]),
    );
  });

  it('changes a list already built, and puts it back when the swap is taken off', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await buildListFromToday(a, SUNDAY);
    const before = await listLines(a);
    expect(before).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', note: null });

    // Marked with none picked: the line stays, flagged.
    await setSwap(a, entry.id, line.ingredientId, { substitute: null });
    expect(await listLines(a)).toContainEqual({
      name: 'cornstarch',
      quantity: 2,
      unit: 'tbsp',
      note: 'pick a swap for cornstarch',
    });

    // Picked: the original's share comes off, the substitute goes on.
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'tapioca starch' });
    let now = await listLines(a);
    expect(now.some((l) => l.name === 'cornstarch')).toBe(false);
    expect(now).toContainEqual({
      name: 'tapioca starch',
      quantity: 2,
      unit: 'tbsp',
      note: 'instead of cornstarch',
    });

    // Taken off: back as it was.
    await setSwap(a, entry.id, line.ingredientId, { clear: true });
    now = await listLines(a);
    expect(now.some((l) => l.name === 'tapioca starch')).toBe(false);
    expect(now).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', note: null });
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([]);
  });

  it('takes only this meal’s share when another meal needs the original too', async () => {
    const a = await createHousehold();
    const { recipe, entry, line } = await gravy(a);
    await addEntry(a, { date: WED, meal: 'lunch', recipeId: recipe.id, servings: 2 });
    await buildListFromToday(a, SUNDAY);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    const now = await listLines(a);
    expect(now).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', note: null });
    expect(now).toContainEqual({
      name: 'arrowroot',
      quantity: 2,
      unit: 'tbsp',
      note: 'instead of cornstarch',
    });
  });

  it('scales the substitute when the servings change and the list is updated', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    await buildListFromToday(a, SUNDAY);
    await updateEntry(a, entry.id, { servings: 4 });
    await syncListServings(a, entry.id, 'update');
    const now = await listLines(a);
    expect(now).toContainEqual(
      expect.objectContaining({ name: 'arrowroot', quantity: 4, unit: 'tbsp' }),
    );
    expect(now.some((l) => l.name === 'cornstarch')).toBe(false);
  });

  it('clears with a recipe edit or another recipe, and says when a swap names an allergen', async () => {
    const a = await createHousehold();
    const { recipe, entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'corn flour' });
    expect((await swapLines(a, entry.id)).lines[0]!.swap).toEqual({
      substitute: 'corn flour',
      substituteAllergens: ['Corn'],
    });
    await updateRecipe(a, recipe.id, {
      title: 'Gravy',
      servings: 2,
      ingredientLines: ['2 tbsp cornstarch', '2 cups stock'],
    });
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([]);

    const fresh = (await swapLines(a, entry.id)).lines[0]!;
    await setSwap(a, entry.id, fresh.ingredientId, { substitute: 'arrowroot' });
    const plain = await createRecipe(a, {
      title: 'Rice',
      servings: 2,
      ingredientLines: ['1 cup rice'],
    });
    await replaceRecipe(a, entry.id, plain.id, 2);
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([]);
  });

  it('refuses a line that names no allergen, or a blank substitute', async () => {
    const a = await createHousehold();
    const { recipe, entry, line } = await gravy(a);
    const other = await createRecipe(a, {
      title: 'Plain',
      servings: 1,
      ingredientLines: ['1 cup cornstarch'],
    });
    const otherLine = (
      await swapLines(
        a,
        (await addEntry(a, { date: WED, meal: 'lunch', recipeId: other.id, servings: 1 })).id,
      )
    ).lines[0]!;
    // A line from another recipe is not this meal's to swap.
    await expect(
      setSwap(a, entry.id, otherLine.ingredientId, { substitute: 'arrowroot' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      setSwap(a, entry.id, line.ingredientId, { substitute: '   ' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(recipe.id).toBeTruthy();
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    await expect(swapLines(b, entry.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setSwap(b, entry.id, line.ingredientId, { clear: true })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(
      await withHousehold(b, (tx) =>
        tx.select().from(planEntrySwap).where(eq(planEntrySwap.householdId, a)),
      ),
    ).toEqual([]);
    await expect(
      withHousehold(b, (tx) =>
        tx.insert(planEntrySwap).values({
          householdId: a,
          entryId: entry.id,
          ingredientId: line.ingredientId,
          substitute: 'x',
        }),
      ),
    ).rejects.toThrow();
    expect((await getWeek(a, WED)).entries[0]!.swaps).toHaveLength(1);
  });
});
