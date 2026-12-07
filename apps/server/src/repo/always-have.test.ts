import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap, slotOf } from '../../test/factories';
import { food } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe } from './recipes';
import {
  answerStarterStaples,
  listFoods,
  mergeFoods,
  setAlwaysHave,
  setNeedNext,
  starterStaplesOffer,
} from './foods';
import {
  addFoodToList,
  addManualItem,
  addRecipeToList,
  getActiveList,
  markAlwaysHave,
  setChecked,
} from './shopping';
import { addEntry, buildListFromToday, getWeekStart, setWeekStart } from './plan';

// A Sunday-start week, 2026-09-20..09-26.
const SUN = '2026-09-20';

async function foodId(householdId: string, name: string): Promise<string> {
  const row = (await listFoods(householdId)).find((f) => f.normalizedName === name);
  if (!row) throw new Error(`no food ${name}`);
  return row.id;
}

async function soup(householdId: string) {
  return createRecipe(householdId, {
    title: 'Soup',
    servings: 2,
    ingredientLines: ['1 tsp salt', '2 leeks', '1 tbsp olive oil'],
  });
}

const names = (list: { items: Array<{ name: string; checked: boolean }> }) =>
  list.items
    .filter((i) => !i.checked)
    .map((i) => i.name)
    .sort();

describe('always have (D65)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('leaves always-have foods off a build and shows them as assumed on hand', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    await setAlwaysHave(a, await foodId(a, 'salt'), true);
    await addEntry(a, { date: SUN, slotId: await slotOf(a, 'dinner'), recipeId: id, servings: 2 });

    await buildListFromToday(a, SUN);
    const list = await getActiveList(a);
    expect(names(list)).toEqual(['leeks', 'olive oil']);
    expect(list.onHand.map((f) => f.name)).toEqual(['salt']);
  });

  it('leaves them off when one recipe is added from its own screen too', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    await setAlwaysHave(a, await foodId(a, 'olive oil'), true);
    const list = await addRecipeToList(a, id, 2);
    expect(names(list)).toEqual(['leeks', 'salt']);
  });

  it('"Need it this time" adds the food once, with no amount', async () => {
    const a = await createHousehold();
    await soup(a);
    const salt = await foodId(a, 'salt');
    await setAlwaysHave(a, salt, true);

    await addFoodToList(a, salt);
    const list = await addFoodToList(a, salt);
    const lines = list.items.filter((i) => i.foodId === salt);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: null, unit: null, source: 'manual' });
    // Waiting on the list, so no longer assumed on hand.
    expect(list.onHand).toEqual([]);
  });

  it('"We always have this" takes the tapped line and recipe lines off, typed and bought ones stay', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    const salt = await foodId(a, 'salt');
    const recipeLine = (await addRecipeToList(a, id, 2)).items.find((i) => i.foodId === salt)!;
    const bought = await addManualItem(a, 'salt');
    await setChecked(a, bought.id, true);
    const typed = await addManualItem(a, 'salt flakes for finishing');
    const typedSalt = await addManualItem(a, 'salt');

    // Tapped on the recipe line: the typed "salt" line stays.
    let list = await markAlwaysHave(a, salt, recipeLine.id);
    expect(list.items.some((i) => i.id === recipeLine.id)).toBe(false);
    expect(list.items.some((i) => i.id === typedSalt.id)).toBe(true);
    expect(list.items.some((i) => i.id === typed.id)).toBe(true);
    expect(list.items.find((i) => i.id === bought.id)?.checked).toBe(true);
    expect((await listFoods(a)).find((f) => f.id === salt)?.alwaysHave).toBe(true);

    // Tapped on the typed line itself: that one goes.
    list = await markAlwaysHave(a, salt, typedSalt.id);
    expect(list.items.some((i) => i.id === typedSalt.id)).toBe(false);
  });

  it('can be unmarked again', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    const salt = await foodId(a, 'salt');
    await setAlwaysHave(a, salt, true);
    await setAlwaysHave(a, salt, false);
    const list = await addRecipeToList(a, id, 2);
    expect(names(list)).toContain('salt');
    expect(list.onHand).toEqual([]);
  });

  it('a merge keeps either food’s marks', async () => {
    const a = await createHousehold();
    await createRecipe(a, { title: 'Two', servings: 1, ingredientLines: ['salt', 'sea salt'] });
    const salt = await foodId(a, 'salt');
    const sea = await foodId(a, 'sea salt');
    await setAlwaysHave(a, sea, true);
    await setNeedNext(a, sea, true);
    await mergeFoods(a, sea, salt);
    const merged = (await listFoods(a)).find((f) => f.id === salt);
    expect(merged).toMatchObject({ alwaysHave: true, needNext: true });
  });
});

describe('running low (D65)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('the next build adds the food and clears the mark, even with no new meals', async () => {
    const a = await createHousehold();
    await soup(a);
    const salt = await foodId(a, 'salt');
    await setAlwaysHave(a, salt, true);
    await setNeedNext(a, salt, true);
    expect((await getActiveList(a)).runningLow.map((f) => f.name)).toEqual(['salt']);

    const result = await buildListFromToday(a, SUN);
    expect(result).toEqual({ added: 0, runningLow: 1, skipped: 0 });
    const list = await getActiveList(a);
    expect(names(list)).toEqual(['salt']);
    expect(list.runningLow).toEqual([]);

    // Cleared: a second build adds nothing more.
    await buildListFromToday(a, SUN);
    expect(names(await getActiveList(a))).toEqual(['salt']);
  });

  it('adds an always-have food that is running low once, beside a new meal that uses it', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    const salt = await foodId(a, 'salt');
    await setAlwaysHave(a, salt, true);
    await setNeedNext(a, salt, true);
    await addEntry(a, { date: SUN, slotId: await slotOf(a, 'dinner'), recipeId: id, servings: 2 });

    expect(await buildListFromToday(a, SUN)).toEqual({ added: 1, runningLow: 1, skipped: 0 });
    const list = await getActiveList(a);
    expect(list.items.filter((i) => i.foodId === salt)).toHaveLength(1);
    expect(list.onHand).toEqual([]);
  });

  it('clears without a second line when the food is already waiting on the list', async () => {
    const a = await createHousehold();
    const { id } = await soup(a);
    const leek = await foodId(a, 'leek');
    await setNeedNext(a, leek, true);
    await addEntry(a, { date: SUN, slotId: await slotOf(a, 'dinner'), recipeId: id, servings: 2 });

    const result = await buildListFromToday(a, SUN);
    expect(result).toEqual({ added: 1, runningLow: 0, skipped: 0 });
    const list = await getActiveList(a);
    expect(list.items.filter((i) => i.foodId === leek)).toHaveLength(1);
    expect(list.runningLow).toEqual([]);
  });

  it('adds a fresh line when the only line for the food is already bought', async () => {
    const a = await createHousehold();
    await soup(a);
    const salt = await foodId(a, 'salt');
    const bought = await addManualItem(a, 'salt');
    await setChecked(a, bought.id, true);
    await setNeedNext(a, salt, true);

    await buildListFromToday(a, SUN);
    const lines = (await getActiveList(a)).items.filter((i) => i.foodId === salt);
    expect(lines.map((i) => i.checked).sort()).toEqual([false, true]);
  });

  it('two builds at once add each running-low food once', async () => {
    const a = await createHousehold();
    await soup(a);
    await setNeedNext(a, await foodId(a, 'salt'), true);
    // The list exists first, so both builds write to one list: without the lock both would read
    // the mark, find no salt line, and add one each.
    await getActiveList(a);
    await Promise.all([buildListFromToday(a, SUN), buildListFromToday(a, SUN)]);
    expect(names(await getActiveList(a))).toEqual(['salt']);
  });
});

describe('starter staples (D65)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('offers the starter foods the household has, and marks only what the cook keeps', async () => {
    const a = await createHousehold();
    await soup(a);
    const offer = await starterStaplesOffer(a);
    expect(offer.offered).toBe(false);
    expect(offer.foods.map((f) => f.name)).toEqual(['olive oil', 'salt']);
    // Offering marks nothing.
    expect((await listFoods(a)).filter((f) => f.alwaysHave)).toEqual([]);

    const salt = await foodId(a, 'salt');
    const leek = await foodId(a, 'leek');
    // A food outside the starter set is ignored, even if sent.
    await answerStarterStaples(a, [salt, leek]);
    const marked = (await listFoods(a)).filter((f) => f.alwaysHave).map((f) => f.name);
    expect(marked).toEqual(['salt']);
    expect((await starterStaplesOffer(a)).offered).toBe(true);
  });

  it('keeps the week start when the answer lands on existing settings, and the reverse', async () => {
    const a = await createHousehold();
    await soup(a);
    await setWeekStart(a, 1);
    await answerStarterStaples(a, []);
    expect(await getWeekStart(a)).toBe(1);
    await setWeekStart(a, 3);
    expect((await starterStaplesOffer(a)).offered).toBe(true);
  });

  it('a "no" records the offer and marks nothing', async () => {
    const a = await createHousehold();
    await soup(a);
    await answerStarterStaples(a, []);
    const offer = await starterStaplesOffer(a);
    expect(offer.offered).toBe(true);
    expect((await listFoods(a)).filter((f) => f.alwaysHave)).toEqual([]);
  });
});

describe('always have and running low across households', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('household B cannot read or change household A’s marks', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await soup(a);
    await soup(b);
    const aSalt = await foodId(a, 'salt');

    await expect(setAlwaysHave(b, aSalt, true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setNeedNext(b, aSalt, true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(markAlwaysHave(b, aSalt, aSalt)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(addFoodToList(b, aSalt)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // The starter answer silently ignores another household's ids.
    await answerStarterStaples(b, [aSalt]);

    const [row] = await withHousehold(a, (tx) => tx.select().from(food).where(eq(food.id, aSalt)));
    expect(row).toMatchObject({ alwaysHave: false, needNext: false });
    expect((await getActiveList(a)).items).toEqual([]);

    // A's marks never show on, or get added by, B's list.
    await setAlwaysHave(a, aSalt, true);
    await setNeedNext(a, aSalt, true);
    const bList = await getActiveList(b);
    expect(bList.onHand).toEqual([]);
    expect(bList.runningLow).toEqual([]);
    expect(await buildListFromToday(b, SUN)).toEqual({ added: 0, runningLow: 0, skipped: 0 });
    expect((await getActiveList(a)).runningLow.map((f) => f.foodId)).toEqual([aSalt]);
  });
});
