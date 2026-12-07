import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap, slotOf } from '../../test/factories';
import { mealPlanEntry, planEntrySwap, recipeIngredient } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe, updateRecipe } from './recipes';
import { addAllergen, listAllergens, removeAllergen } from './allergens';
import { addManualItem, getActiveList, updateItem } from './shopping';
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
  const entry = await addEntry(a, {
    date: WED,
    slotId: await slotOf(a, 'dinner'),
    recipeId: recipe.id,
    servings,
  });
  const { lines } = await swapLines(a, entry.id);
  return { recipe, entry, line: lines[0]! };
}

async function listLines(a: string) {
  return (await getActiveList(a)).items.map((i) => ({
    name: i.name,
    quantity: i.quantity,
    unit: i.unit,
    notes: i.swapNotes,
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
    const taco = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'lunch'),
      recipeId: tacos.id,
      servings: 2,
    });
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
        { name: 'arrowroot', quantity: 2, unit: 'tbsp', notes: ['instead of cornstarch'] },
      ]),
    );
    expect((await listLines(a)).some((l) => l.name === 'cornstarch')).toBe(false);
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([
      {
        ingredientId: line.ingredientId,
        original: '2 tbsp cornstarch',
        substitute: 'arrowroot',
        substituteAllergens: [],
      },
    ]);
  });

  it('keeps the original flagged while no substitute is picked', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: null });
    await buildListFromToday(a, SUNDAY);
    expect(await listLines(a)).toEqual(
      expect.arrayContaining([
        { name: 'cornstarch', quantity: 2, unit: 'tbsp', notes: ['pick a swap for cornstarch'] },
      ]),
    );
  });

  it('changes a list already built, and puts it back when the swap is taken off', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await buildListFromToday(a, SUNDAY);
    const before = await listLines(a);
    expect(before).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', notes: [] });

    // Marked with none picked: the line stays, flagged.
    await setSwap(a, entry.id, line.ingredientId, { substitute: null });
    expect(await listLines(a)).toContainEqual({
      name: 'cornstarch',
      quantity: 2,
      unit: 'tbsp',
      notes: ['pick a swap for cornstarch'],
    });

    // Picked: the original's share comes off, the substitute goes on.
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'tapioca starch' });
    let now = await listLines(a);
    expect(now.some((l) => l.name === 'cornstarch')).toBe(false);
    expect(now).toContainEqual({
      name: 'tapioca starch',
      quantity: 2,
      unit: 'tbsp',
      notes: ['instead of cornstarch'],
    });

    // Taken off: back as it was.
    await setSwap(a, entry.id, line.ingredientId, { clear: true });
    now = await listLines(a);
    expect(now.some((l) => l.name === 'tapioca starch')).toBe(false);
    expect(now).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', notes: [] });
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([]);
  });

  it('takes only this meal’s share when another meal needs the original too', async () => {
    const a = await createHousehold();
    const { recipe, entry, line } = await gravy(a);
    await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'lunch'),
      recipeId: recipe.id,
      servings: 2,
    });
    await buildListFromToday(a, SUNDAY);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    const now = await listLines(a);
    expect(now).toContainEqual({ name: 'cornstarch', quantity: 2, unit: 'tbsp', notes: [] });
    expect(now).toContainEqual({
      name: 'arrowroot',
      quantity: 2,
      unit: 'tbsp',
      notes: ['instead of cornstarch'],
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
        (
          await addEntry(a, {
            date: WED,
            slotId: await slotOf(a, 'lunch'),
            recipeId: other.id,
            servings: 1,
          })
        ).id,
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

  it('keeps a shared flag while another meal still needs it', async () => {
    const a = await createHousehold();
    const { recipe, entry, line } = await gravy(a);
    const other = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'lunch'),
      recipeId: recipe.id,
      servings: 2,
    });
    await buildListFromToday(a, SUNDAY);
    await setSwap(a, entry.id, line.ingredientId, { substitute: null });
    await setSwap(a, other.id, line.ingredientId, { substitute: null });
    // One meal picks; the other's share stays, still flagged, and not called swapped.
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    const now = await listLines(a);
    expect(now).toContainEqual({
      name: 'cornstarch',
      quantity: 2,
      unit: 'tbsp',
      notes: ['pick a swap for cornstarch'],
    });
    expect(now).toContainEqual({
      name: 'arrowroot',
      quantity: 2,
      unit: 'tbsp',
      notes: ['instead of cornstarch'],
    });
  });

  it('swaps a line with no amount on a list already built', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'wheat', level: 'avoid' });
    const bread = await createRecipe(a, {
      title: 'Flatbread',
      servings: 2,
      ingredientLines: ['flour, for dusting', '1 cup water'],
    });
    const meal = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: bread.id,
      servings: 2,
    });
    await buildListFromToday(a, SUNDAY);
    expect((await listLines(a)).map((l) => l.name)).toEqual(['flour']);
    const flour = (await swapLines(a, meal.id)).lines[0]!;
    await setSwap(a, meal.id, flour.ingredientId, { substitute: 'rice flour' });
    expect(await listLines(a)).toEqual([
      { name: 'rice flour', quantity: null, unit: null, notes: ['instead of flour'] },
    ]);
    await setSwap(a, meal.id, flour.ingredientId, { clear: true });
    expect(await listLines(a)).toEqual([{ name: 'flour', quantity: null, unit: null, notes: [] }]);
  });

  it('can take a swap off once its line names no allergen, and keeps it through a move', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    await updateEntry(a, entry.id, { date: '2026-09-24' });
    expect((await getWeek(a, WED)).entries[0]!.swaps).toHaveLength(1);
    const [corn] = await listAllergens(a);
    await removeAllergen(a, corn!.id);
    // Still listed, so it can be found, and taken off.
    expect((await swapLines(a, entry.id)).lines).toMatchObject([
      { ingredientId: line.ingredientId, allergens: [], swap: { substitute: 'arrowroot' } },
    ]);
    await setSwap(a, entry.id, line.ingredientId, { clear: true });
    expect((await getWeek(a, WED)).entries[0]!.swaps).toEqual([]);
  });

  it('swaps a linked recipe by its own lines, and a pending swap keeps the rest', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'peanut', level: 'avoid' });
    await createRecipe(a, {
      title: 'Peanut sauce',
      servings: 2,
      ingredientLines: ['2 tbsp peanut butter', '1 lime'],
    });
    const noodles = await createRecipe(a, {
      title: 'Noodles',
      servings: 2,
      ingredientLines: ['1 batch [[Peanut sauce]]', '8 oz rice noodles'],
    });
    const meal = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: noodles.id,
      servings: 2,
    });
    const { lines } = await swapLines(a, meal.id);
    // The linking line is not offered; the line inside it is.
    expect(lines.map((l) => l.rawText)).toEqual(['2 tbsp peanut butter']);
    await buildListFromToday(a, SUNDAY);
    await setSwap(a, meal.id, lines[0]!.ingredientId, { substitute: null });
    const names = (await listLines(a)).map((l) => l.name).sort();
    expect(names).toEqual(['lime', 'peanut butter', 'rice noodles']);
    expect((await listLines(a)).find((l) => l.name === 'peanut butter')!.notes).toEqual([
      'pick a swap for peanut butter',
    ]);
  });

  it('flags an original the list could not take off, and never a line typed by hand', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await buildListFromToday(a, SUNDAY);
    await addManualItem(a, 'cornstarch');
    // The cook changed the built line to a box, so 2 tbsp can't be taken from it.
    const built = (await getActiveList(a)).items.find(
      (i) => i.name === 'cornstarch' && i.source === 'recipe',
    )!;
    await updateItem(a, built.id, { quantity: 1, unit: 'box' });
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'arrowroot' });
    const items = (await getActiveList(a)).items;
    expect(items.find((i) => i.id === built.id)!.swapNotes).toEqual(['swapped for arrowroot']);
    expect(items.find((i) => i.source === 'manual')!.swapNotes).toEqual([]);
  });

  it('leaves a line with no food alone when the servings change', async () => {
    const a = await createHousehold();
    const soup = await createRecipe(a, {
      title: 'Soup',
      servings: 2,
      ingredientLines: ['2 cups mystery stock', '1 onion'],
    });
    await withHousehold(a, (tx) =>
      tx
        .update(recipeIngredient)
        .set({ foodId: null })
        .where(eq(recipeIngredient.rawText, '2 cups mystery stock')),
    );
    const meal = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: soup.id,
      servings: 2,
    });
    await buildListFromToday(a, SUNDAY);
    await updateEntry(a, meal.id, { servings: 4 });
    await syncListServings(a, meal.id, 'update');
    const stock = (await listLines(a)).filter((l) => l.name === '2 cups mystery stock');
    expect(stock).toHaveLength(1);
  });

  it('keeps a far-off meal’s flag after two weeks, while its day has not come', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const recipe = await createRecipe(a, {
      title: 'Gravy',
      servings: 2,
      ingredientLines: ['2 tbsp cornstarch'],
    });
    const later = '2099-01-01';
    const meal = await addEntry(a, {
      date: later,
      slotId: await slotOf(a, 'dinner'),
      recipeId: recipe.id,
      servings: 2,
    });
    await buildListFromToday(a, SUNDAY);
    const line = (await swapLines(a, meal.id)).lines[0]!;
    await setSwap(a, meal.id, line.ingredientId, { substitute: null });
    await withHousehold(a, (tx) =>
      tx
        .update(mealPlanEntry)
        .set({ addedToListAt: new Date(Date.now() - 30 * 86_400_000) })
        .where(eq(mealPlanEntry.id, meal.id)),
    );
    expect((await listLines(a))[0]!.notes).toEqual(['pick a swap for cornstarch']);
  });

  it('never puts water on the list as a substitute', async () => {
    const a = await createHousehold();
    const { entry, line } = await gravy(a);
    await setSwap(a, entry.id, line.ingredientId, { substitute: 'water' });
    await buildListFromToday(a, SUNDAY);
    expect((await listLines(a)).map((l) => l.name)).toEqual(['stock']);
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
