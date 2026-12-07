import { describe, it, expect, beforeEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap, slotOf } from '../../test/factories';
import {
  foodLabelCheck,
  householdAllergen,
  householdAllergenWord,
  recipeIngredient,
} from '../db/schema';
import { addFoodToList, addManualItem, getActiveList } from './shopping';
import { listFoods, mergeFoods } from './foods';
import { withHousehold } from './tenant';
import { createRecipe, updateRecipe } from './recipes';
import {
  addAllergen,
  addAllergenWord,
  labelFoods,
  listAllergens,
  recipeAllergens,
  allergenFreeRecipes,
  removeAllergen,
  setAllergenLevel,
  setAllergenWordLevel,
  setLabelCheck,
} from './allergens';
import {
  addEntry,
  buildListFromToday,
  getWeek,
  replaceRecipe,
  setAllergensChecked,
  updateEntry,
} from './plan';

const WED = '2026-09-23';

describe('household allergens (D66)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('finds a hit at each level on the recipe line and the planned meal', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    await addAllergen(a, { key: 'corn', level: 'check' });
    const { id } = await createRecipe(a, {
      title: 'Gumbo',
      servings: 4,
      ingredientLines: ['1 lb shrimp, peeled', '2 tbsp cornstarch', '1 onion'],
    });
    const lines = (await recipeAllergens(a, id)).lines;
    expect(lines.map((l) => l.hits.map((h) => [h.label, h.level]))).toEqual([
      [['Shellfish', 'avoid']],
      [['Corn', 'check']],
    ]);

    await addEntry(a, { date: WED, slotId: await slotOf(a, 'dinner'), recipeId: id, servings: 4 });
    const [entry] = (await getWeek(a, WED)).entries;
    expect(entry!.allergens.map((h) => h.label).sort()).toEqual(['Corn', 'Shellfish']);
  });

  it('does not flag a near miss', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    await addAllergen(a, { key: 'egg', level: 'avoid' });
    // Peanut butter is not butter: Milk must not fire on it.
    await addAllergen(a, { key: 'milk', level: 'avoid' });
    const { id } = await createRecipe(a, {
      title: 'Roast',
      servings: 2,
      ingredientLines: ['1 tsp black peppercorns', '1 eggplant', '2 tbsp peanut butter'],
    });
    expect((await recipeAllergens(a, id)).lines).toEqual([]);
  });

  it('finds a word the household added, including in the note a brand moved to', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const [corn] = await listAllergens(a);
    await addAllergenWord(a, corn!.id, '  Dextrose ');
    await addAllergen(a, { label: 'Mango', level: 'avoid' });
    const [, mango] = await listAllergens(a);
    await addAllergenWord(a, mango!.id, 'mango');
    const { id } = await createRecipe(a, {
      title: 'Smoothie',
      servings: 1,
      ingredientLines: ['1 tsp dextrose', '1 ripe mango'],
    });
    expect((await recipeAllergens(a, id)).lines.map((l) => l.hits[0]!.label)).toEqual([
      'Corn',
      'Mango',
    ]);
  });

  it('follows a linked recipe and marks the line that links it', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    await createRecipe(a, {
      title: 'Seafood Stock',
      servings: 4,
      ingredientLines: ['1 lb shrimp shells'],
    });
    const { id } = await createRecipe(a, {
      title: 'Risotto',
      servings: 4,
      ingredientLines: ['1 cup rice', '4 cups [[Seafood Stock]]'],
    });
    const lines = (await recipeAllergens(a, id)).lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.hits[0]).toMatchObject({ label: 'Shellfish', words: ['shrimp'] });
  });

  it('changes a level, and stops warning once removed', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'sesame', level: 'avoid' });
    const [sesame] = await listAllergens(a);
    await setAllergenLevel(a, sesame!.id, 'check');
    const { id } = await createRecipe(a, {
      title: 'Dip',
      servings: 2,
      ingredientLines: ['2 tbsp tahini'],
    });
    expect((await recipeAllergens(a, id)).lines[0]!.hits[0]!.level).toBe('check');
    await removeAllergen(a, sesame!.id);
    expect((await recipeAllergens(a, id)).lines).toEqual([]);
  });

  it('follows a loop of linked recipes without hanging, and still finds what is in it', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'sesame', level: 'avoid' });
    const alpha = await createRecipe(a, {
      title: 'Alpha',
      servings: 1,
      ingredientLines: ['1 tbsp tahini', '1 cup rice'],
    });
    const beta = await createRecipe(a, {
      title: 'Beta',
      servings: 1,
      ingredientLines: ['1 [[Alpha]]'],
    });
    // Saving refuses a loop, so make one in the table, as old or imported data might hold.
    await withHousehold(a, (tx) =>
      tx
        .update(recipeIngredient)
        .set({ linkedRecipeId: beta.id })
        .where(and(eq(recipeIngredient.recipeId, alpha.id), eq(recipeIngredient.position, 1))),
    );
    const lines = (await recipeAllergens(a, beta.id)).lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.hits[0]).toMatchObject({ label: 'Sesame', words: ['tahini'] });
  });

  it('gives every recipe in a loop everything in the loop, whichever is read first', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    const p = await createRecipe(a, {
      title: 'P',
      servings: 1,
      ingredientLines: ['1 lb shrimp', '1 cup rice'],
    });
    const c = await createRecipe(a, { title: 'C', servings: 1, ingredientLines: ['1 [[P]]'] });
    const b = await createRecipe(a, { title: 'B', servings: 1, ingredientLines: ['1 [[C]]'] });
    // P links B, so P -> B -> C -> P; saving refuses a loop, so write it in the table.
    await withHousehold(a, (tx) =>
      tx
        .update(recipeIngredient)
        .set({ linkedRecipeId: b.id })
        .where(and(eq(recipeIngredient.recipeId, p.id), eq(recipeIngredient.position, 1))),
    );
    await addEntry(a, { date: WED, slotId: await slotOf(a, 'lunch'), recipeId: p.id, servings: 1 });
    await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: b.id,
      servings: 1,
    });
    const entries = (await getWeek(a, WED)).entries;
    for (const e of entries) expect(e.allergens.map((h) => h.label)).toEqual(['Shellfish']);
    expect(c.id).toBeTruthy();
  });

  it('maps a typed common name to Hearth’s allergen, and two adds at once keep the stricter level', async () => {
    const a = await createHousehold();
    await addAllergen(a, { label: 'Tree nuts', level: 'avoid' });
    expect((await listAllergens(a))[0]).toMatchObject({ key: 'tree-nut', label: 'Tree nut' });
    await Promise.all([
      addAllergen(a, { key: 'milk', level: 'check' }),
      addAllergen(a, { label: 'Dairy', level: 'avoid' }),
    ]);
    const milk = (await listAllergens(a)).find((x) => x.key === 'milk');
    expect(milk?.level).toBe('avoid');
  });

  it('treats a typed name Hearth knows as Hearth’s allergen, and never weakens one on a re-add', async () => {
    const a = await createHousehold();
    await addAllergen(a, { label: 'corn', level: 'check' });
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const all = await listAllergens(a);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ key: 'corn', label: 'Corn', level: 'avoid' });
    await addAllergen(a, { key: 'corn', level: 'check' });
    expect((await listAllergens(a))[0]!.level).toBe('avoid');
  });

  it('finds a household’s own allergen by its name, and refuses a word that could never match', async () => {
    const a = await createHousehold();
    await addAllergen(a, { label: 'Mustard', level: 'avoid' });
    const [mustard] = await listAllergens(a);
    await expect(addAllergenWord(a, mustard!.id, 'a b c d e f g')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    const { id } = await createRecipe(a, {
      title: 'Dressing',
      servings: 1,
      ingredientLines: ['1 tsp Dijon mustard'],
    });
    expect((await recipeAllergens(a, id)).lines[0]!.hits[0]!.label).toBe('Mustard');
  });

  it('warns once that it could not check an allergen it no longer knows', async () => {
    const a = await createHousehold();
    await withHousehold(a, (tx) =>
      tx.insert(householdAllergen).values({ householdId: a, label: 'Lupin', allergenKey: 'lupin' }),
    );
    const { id } = await createRecipe(a, {
      title: 'Rice',
      servings: 1,
      ingredientLines: ['1 cup rice', '1 cup water'],
    });
    const result = await recipeAllergens(a, id);
    expect(result.lines).toEqual([]);
    expect(result.unchecked).toEqual([
      { label: 'Lupin', level: 'avoid', words: [], unchecked: true },
    ]);
    await addEntry(a, { date: WED, slotId: await slotOf(a, 'dinner'), recipeId: id, servings: 1 });
    const [entry] = (await getWeek(a, WED)).entries;
    expect(entry!.allergens).toEqual([
      { label: 'Lupin', level: 'avoid', words: [], unchecked: true },
    ]);
  });

  it('warns at each word’s own level, and not at all for an ignored trace', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const [corn] = await listAllergens(a);
    await addAllergenWord(a, corn!.id, 'baking powder', 'ignore');
    await addAllergenWord(a, corn!.id, 'cornstarch', 'check');
    const pancakes = await createRecipe(a, {
      title: 'Pancakes',
      servings: 2,
      ingredientLines: ['2 tsp baking powder', '1 tbsp cornstarch'],
    });
    const lines = (await recipeAllergens(a, pancakes.id)).lines;
    expect(lines.map((l) => l.hits.map((h) => [h.level, h.words]))).toEqual([
      [['check', ['cornstarch']]],
    ]);
    // Added again with no level: keeps the level it has.
    await addAllergenWord(a, corn!.id, 'cornstarch');
    expect((await listAllergens(a))[0]!.words.find((w) => w.word === 'cornstarch')?.level).toBe(
      'check',
    );
    // The same word added again takes the new level.
    await addAllergenWord(a, corn!.id, 'Baking Powder', 'avoid');
    const words = (await listAllergens(a))[0]!.words;
    expect(words.filter((w) => w.word === 'baking powder').map((w) => w.level)).toEqual(['avoid']);
    const ignored = words.find((w) => w.word === 'cornstarch')!;
    await setAllergenWordLevel(a, ignored.id, 'ignore');
    expect((await recipeAllergens(a, pancakes.id)).lines.map((l) => l.hits[0]!.words)).toEqual([
      ['baking powder'],
    ]);
  });

  it('refuses an allergen Hearth does not know', async () => {
    const a = await createHousehold();
    await expect(addAllergen(a, { key: 'not-a-key', level: 'avoid' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await addAllergen(a, { key: 'peanut', level: 'avoid' });
    const [peanut] = await listAllergens(a);
    await addAllergenWord(a, peanut!.id, 'goober pea');
    const bRecipe = await createRecipe(b, {
      title: 'Satay',
      servings: 2,
      ingredientLines: ['1 cup peanuts'],
    });
    // A's allergens never warn on B's meals, and B cannot see or change them.
    expect((await recipeAllergens(b, bRecipe.id)).lines).toEqual([]);
    expect(await listAllergens(b)).toEqual([]);
    await expect(setAllergenLevel(b, peanut!.id, 'check')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(addAllergenWord(b, peanut!.id, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await removeAllergen(b, peanut!.id)).toBe(false);
    const aRecipe = await createRecipe(a, {
      title: 'Mine',
      servings: 1,
      ingredientLines: ['1 cup rice'],
    });
    await expect(recipeAllergens(b, aRecipe.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const raw = await withHousehold(b, async (tx) => [
      ...(await tx.select().from(householdAllergen).where(eq(householdAllergen.householdId, a))),
      ...(await tx
        .select()
        .from(householdAllergenWord)
        .where(eq(householdAllergenWord.householdId, a))),
    ]);
    expect(raw).toEqual([]);
    await expect(
      withHousehold(b, (tx) =>
        tx.insert(householdAllergen).values({ householdId: a, label: 'X', allergenKey: null }),
      ),
    ).rejects.toThrow();
    expect((await listAllergens(a))[0]).toMatchObject({ label: 'Peanut', level: 'avoid' });
  });
});

describe('the cook’s answers to a warning (D66)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  async function gumbo(a: string) {
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    const { id } = await createRecipe(a, {
      title: 'Gumbo',
      servings: 4,
      ingredientLines: ['1 lb shrimp', '1 onion'],
    });
    const entry = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: id,
      servings: 4,
    });
    return { recipeId: id, entry };
  }

  it('folds a warning once checked, and opens it again when anything it names changes', async () => {
    const a = await createHousehold();
    const { recipeId, entry } = await gumbo(a);
    expect(entry.allergenKey).not.toBeNull();
    expect(entry.allergensChecked).toBe(false);

    const checked = await setAllergensChecked(a, entry.id, entry.allergenKey);
    expect(checked!.allergensChecked).toBe(true);
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(true);

    // Servings change how much, not what: still checked.
    await updateEntry(a, entry.id, { servings: 6 });
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(true);

    // A new allergen found in it opens the warning again.
    await addAllergen(a, { label: 'Onion', level: 'check' });
    let now = (await getWeek(a, WED)).entries[0]!;
    expect(now.allergensChecked).toBe(false);

    // Checked again, then the recipe is edited: open again, even with the same hits.
    await setAllergensChecked(a, entry.id, now.allergenKey);
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    await updateRecipe(a, recipeId, {
      title: 'Gumbo',
      servings: 4,
      ingredientLines: ['1 lb shrimp', '1 onion', '1 bay leaf'],
    });
    now = (await getWeek(a, WED)).entries[0]!;
    expect(now.allergensChecked).toBe(false);

    // Checked again, then moved to another day: open again.
    await setAllergensChecked(a, entry.id, now.allergenKey);
    await updateEntry(a, entry.id, { date: '2026-09-24' });
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);
  });

  it('refuses to fold a warning that changed since the cook saw it, and can be undone', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    await addAllergen(a, { label: 'Onion', level: 'check' });
    await expect(setAllergensChecked(a, entry.id, entry.allergenKey)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);

    const shown = (await getWeek(a, WED)).entries[0]!;
    await setAllergensChecked(a, entry.id, shown.allergenKey);
    const undone = await setAllergensChecked(a, entry.id, null);
    expect(undone!.allergensChecked).toBe(false);
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);
  });

  it('never folds a meal with nothing to warn of, and a removed allergen leaves nothing folded', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    await setAllergensChecked(a, entry.id, entry.allergenKey);
    const [shellfish] = await listAllergens(a);
    await removeAllergen(a, shellfish!.id);
    const now = (await getWeek(a, WED)).entries[0]!;
    expect(now.allergens).toEqual([]);
    expect(now.allergenKey).toBeNull();
    expect(now.allergensChecked).toBe(false);
    // Watched again exactly as before: the same warning, but the cook has not read it since.
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    const back = (await getWeek(a, WED)).entries[0]!;
    expect(back.allergenKey).toBe(entry.allergenKey);
    expect(back.allergensChecked).toBe(false);
  });

  it('opens again after a move there and back, but not after a drop on its own slot', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    await setAllergensChecked(a, entry.id, entry.allergenKey);
    await updateEntry(a, entry.id, { date: WED, slotId: await slotOf(a, 'dinner') });
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(true);
    await updateEntry(a, entry.id, { slotId: await slotOf(a, 'lunch') });
    await updateEntry(a, entry.id, { slotId: await slotOf(a, 'dinner') });
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);
  });

  it('opens every folded warning when an allergen word or level changes', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    const [shellfish] = await listAllergens(a);
    const fold = async () => {
      const now = (await getWeek(a, WED)).entries[0]!;
      await setAllergensChecked(a, entry.id, now.allergenKey);
      expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(true);
    };
    const open = async () =>
      expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);
    await fold();
    await addAllergenWord(a, shellfish!.id, 'langoustine');
    await open();
    await fold();
    const word = (await listAllergens(a))[0]!.words[0]!;
    await setAllergenWordLevel(a, word.id, 'check');
    await open();
    await fold();
    await setAllergenLevel(a, shellfish!.id, 'avoid');
    await open();
  });

  it('refuses a key it never gave, and any key for a meal with nothing to warn of', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    await expect(setAllergensChecked(a, entry.id, 'made-up')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const plain = await createRecipe(a, {
      title: 'Rice',
      servings: 2,
      ingredientLines: ['1 cup rice'],
    });
    const rice = await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'lunch'),
      recipeId: plain.id,
      servings: 2,
    });
    expect(rice.allergenKey).toBeNull();
    await expect(setAllergensChecked(a, rice.id, entry.allergenKey)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('picks another recipe in the same place, off the list and unchecked', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    await setAllergensChecked(a, entry.id, entry.allergenKey);
    await buildListFromToday(a, '2026-09-20');
    const safe = await createRecipe(a, {
      title: 'Red beans',
      servings: 4,
      ingredientLines: ['1 lb red beans'],
    });
    const swapped = await replaceRecipe(a, entry.id, safe.id, 6);
    expect(swapped).toMatchObject({
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      servings: 6,
      onList: false,
      listServings: null,
      allergens: [],
      allergensChecked: false,
    });
    expect(swapped!.recipe.title).toBe('Red beans');
  });

  it('refuses to put a recipe that warns in a meal’s place, whatever the picker showed', async () => {
    const a = await createHousehold();
    const { entry } = await gumbo(a);
    const boil = await createRecipe(a, {
      title: 'Crab boil',
      servings: 4,
      ingredientLines: ['2 lb crab legs'],
    });
    await expect(replaceRecipe(a, entry.id, boil.id, 4)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await getWeek(a, WED)).entries[0]!.recipe.title).toBe('Gumbo');
  });

  it('offers only recipes with no allergen at either level', async () => {
    const a = await createHousehold();
    expect(await allergenFreeRecipes(a)).toEqual({ ids: [], unchecked: false });
    await addAllergen(a, { key: 'shellfish', level: 'avoid' });
    await addAllergen(a, { key: 'corn', level: 'check' });
    await createRecipe(a, { title: 'Shrimp', servings: 2, ingredientLines: ['1 lb shrimp'] });
    const corn = await createRecipe(a, {
      title: 'Gravy',
      servings: 2,
      ingredientLines: ['1 tbsp cornstarch'],
    });
    const plain = await createRecipe(a, {
      title: 'Rice',
      servings: 2,
      ingredientLines: ['1 cup rice'],
    });
    // A line linking the shrimp recipe carries its allergen, so the bowl is not offered either.
    await createRecipe(a, {
      title: 'Shrimp bowl',
      servings: 2,
      ingredientLines: ['1 [[Shrimp]]', '1 cup rice'],
    });
    expect(await allergenFreeRecipes(a)).toEqual({ ids: [plain.id], unchecked: false });

    // A trace the household ignores leaves the recipe offered.
    const [cornAllergen] = (await listAllergens(a)).filter((x) => x.label === 'Corn');
    await addAllergenWord(a, cornAllergen!.id, 'cornstarch', 'ignore');
    expect((await allergenFreeRecipes(a)).ids.sort()).toEqual([plain.id, corn.id].sort());
  });

  it('offers no recipe when an allergen cannot be checked', async () => {
    const a = await createHousehold();
    await createRecipe(a, { title: 'Rice', servings: 2, ingredientLines: ['1 cup rice'] });
    await withHousehold(a, (tx) =>
      tx
        .insert(householdAllergen)
        .values({ householdId: a, allergenKey: 'retired-key', label: 'Retired', level: 'avoid' }),
    );
    expect(await allergenFreeRecipes(a)).toEqual({ ids: [], unchecked: true });
  });

  it('treats the household’s own allergen with nothing to match as not checked', async () => {
    const a = await createHousehold();
    const plain = await createRecipe(a, {
      title: 'Rice',
      servings: 2,
      ingredientLines: ['1 cup rice'],
    });
    // A name no word can be made of, and no words of its own: it could never match anything.
    await withHousehold(a, (tx) =>
      tx
        .insert(householdAllergen)
        .values({ householdId: a, allergenKey: null, label: 'Smør', level: 'avoid' }),
    );
    expect(await allergenFreeRecipes(a)).toEqual({ ids: [], unchecked: true });
    await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: plain.id,
      servings: 2,
    });
    const [entry] = (await getWeek(a, WED)).entries;
    expect(entry!.allergens).toMatchObject([{ label: 'Smør', unchecked: true }]);
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const { entry } = await gumbo(a);
    const bRecipe = await createRecipe(b, {
      title: 'Shrimp',
      servings: 2,
      ingredientLines: ['1 lb shrimp'],
    });
    // B has no allergens, so A's never mark B's recipes, and A is never offered B's.
    expect(await allergenFreeRecipes(b)).toEqual({ ids: [bRecipe.id], unchecked: false });
    expect((await allergenFreeRecipes(a)).ids).not.toContain(bRecipe.id);
    // B cannot answer A's warning or swap A's meal, nor put B's recipe into A's plan.
    expect(await setAllergensChecked(b, entry.id, entry.allergenKey)).toBeNull();
    expect((await getWeek(a, WED)).entries[0]!.allergensChecked).toBe(false);
    expect(await replaceRecipe(b, entry.id, bRecipe.id, 2)).toBeNull();
    await expect(replaceRecipe(a, entry.id, bRecipe.id, 2)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await getWeek(a, WED)).entries[0]!.recipe.title).toBe('Gumbo');
  });
});

describe('read the label (D80)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  async function setup(a: string) {
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    await addAllergen(a, { key: 'milk', level: 'check' });
    const sauce = await createRecipe(a, {
      title: 'Glaze',
      servings: 2,
      ingredientLines: ['2 tbsp corn syrup', '1 tbsp butter'],
    });
    const main = await createRecipe(a, {
      title: 'Ham',
      servings: 4,
      ingredientLines: ['1 ham', '1 [[Glaze]]', '1 tsp cornstarch'],
    });
    const [corn, milk] = await listAllergens(a);
    return { sauce, main, corn: corn!, milk: milk! };
  }

  it('offers each food that names an allergen, linked recipes followed', async () => {
    const a = await createHousehold();
    const { main } = await setup(a);
    const { foods } = await labelFoods(a, main.id);
    expect(
      foods.map((f) => [f.name, f.allergens.map((x) => [x.label, x.level, x.checked])]),
    ).toEqual([
      ['butter', [['Milk', 'check', false]]],
      ['corn syrup', [['Corn', 'avoid', false]]],
      ['cornstarch', [['Corn', 'avoid', false]]],
    ]);
  });

  it('says “Check label” on every list line of a marked food, however it got there', async () => {
    const a = await createHousehold();
    const { main, corn } = await setup(a);
    const syrup = (await labelFoods(a, main.id)).foods.find((f) => f.name === 'corn syrup')!;
    await setLabelCheck(a, syrup.foodId, corn.id, true);
    // Twice is the same as once.
    await setLabelCheck(a, syrup.foodId, corn.id, true);
    expect(
      (await labelFoods(a, main.id)).foods.find((f) => f.name === 'corn syrup')!.allergens,
    ).toMatchObject([{ label: 'Corn', checked: true }]);

    await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: main.id,
      servings: 4,
    });
    await buildListFromToday(a, '2026-09-20');
    await addManualItem(a, 'corn syrup');
    const lines = (await getActiveList(a)).items.filter((i) => i.foodId === syrup.foodId);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.labelChecks).toEqual(['Corn']);
    const starch = (await getActiveList(a)).items.find((i) => i.name === 'cornstarch')!;
    expect(starch.labelChecks).toEqual([]);
    expect((await listFoods(a)).find((f) => f.id === syrup.foodId)!.labelChecks).toMatchObject([
      { label: 'Corn' },
    ]);

    await setLabelCheck(a, syrup.foodId, corn.id, false);
    for (const line of (await getActiveList(a)).items) expect(line.labelChecks).toEqual([]);
  });

  it('keeps a mark through a food merge, and drops it with its allergen', async () => {
    const a = await createHousehold();
    const { main, corn } = await setup(a);
    const { foods } = await labelFoods(a, main.id);
    const syrup = foods.find((f) => f.name === 'corn syrup')!;
    const starch = foods.find((f) => f.name === 'cornstarch')!;
    await setLabelCheck(a, syrup.foodId, corn.id, true);
    await setLabelCheck(a, starch.foodId, corn.id, true);
    // Both marked: the merge keeps one, without a clash.
    await mergeFoods(a, syrup.foodId, starch.foodId);
    expect((await listFoods(a)).find((f) => f.id === starch.foodId)!.labelChecks).toMatchObject([
      { label: 'Corn' },
    ]);
    const butter = foods.find((f) => f.name === 'butter')!;
    const other = await createRecipe(a, {
      title: 'Toast',
      servings: 1,
      ingredientLines: ['1 tsp corn syrup'],
    });
    const fresh = (await labelFoods(a, other.id)).foods[0]!;
    await setLabelCheck(a, fresh.foodId, corn.id, true);
    await mergeFoods(a, fresh.foodId, butter.foodId);
    expect((await listFoods(a)).find((f) => f.id === butter.foodId)!.labelChecks).toMatchObject([
      { label: 'Corn' },
    ]);

    await removeAllergen(a, corn.id);
    for (const f of await listFoods(a)) expect(f.labelChecks).toEqual([]);
  });

  it('says it on a food added from on hand, after a merge, and lists every mark', async () => {
    const a = await createHousehold();
    const { main, corn } = await setup(a);
    const { foods } = await labelFoods(a, main.id);
    const syrup = foods.find((f) => f.name === 'corn syrup')!;
    const starch = foods.find((f) => f.name === 'cornstarch')!;
    await setLabelCheck(a, syrup.foodId, corn.id, true);
    await addFoodToList(a, syrup.foodId);
    await addManualItem(a, 'cornstarch');
    expect((await getActiveList(a)).labelMarks).toEqual([
      { foodId: syrup.foodId, normalizedName: expect.any(String), labels: ['Corn'] },
    ]);
    // The cornstarch line points at the food merged away; it now says it too.
    await mergeFoods(a, starch.foodId, syrup.foodId);
    const list = await getActiveList(a);
    expect(list.items.length).toBe(2);
    for (const line of list.items) {
      expect(line.foodId).toBe(syrup.foodId);
      expect(line.labelChecks).toEqual(['Corn']);
    }
  });

  it('follows a loop of linked recipes once, and names allergens it cannot look for', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const one = await createRecipe(a, {
      title: 'One',
      servings: 1,
      ingredientLines: ['1 tbsp corn syrup', '1 cup water'],
    });
    const two = await createRecipe(a, {
      title: 'Two',
      servings: 1,
      ingredientLines: ['1 [[One]]', '1 tsp cornstarch'],
    });
    // The editor refuses a loop, so make one by hand: One's water line links back to Two.
    await withHousehold(a, (tx) =>
      tx
        .update(recipeIngredient)
        .set({ linkedRecipeId: two.id })
        .where(
          and(
            eq(recipeIngredient.householdId, a),
            eq(recipeIngredient.recipeId, one.id),
            eq(recipeIngredient.rawText, '1 cup water'),
          ),
        ),
    );
    const read = await labelFoods(a, one.id);
    expect(read.foods.map((f) => f.name)).toEqual(['corn syrup', 'cornstarch']);
    expect(read.unchecked).toEqual([]);
    await withHousehold(a, (tx) =>
      tx
        .insert(householdAllergen)
        .values({ householdId: a, allergenKey: null, label: 'Smør', level: 'avoid' }),
    );
    expect((await labelFoods(a, two.id)).unchecked).toEqual(['Smør']);
  });

  it('names a matching line with no food by its text', async () => {
    const a = await createHousehold();
    await addAllergen(a, { key: 'corn', level: 'avoid' });
    const { id } = await createRecipe(a, {
      title: 'Bread',
      servings: 1,
      ingredientLines: ['2 cups flour', '1 tbsp corn syrup'],
    });
    await withHousehold(a, (tx) =>
      tx
        .update(recipeIngredient)
        .set({ foodId: null })
        .where(and(eq(recipeIngredient.householdId, a), eq(recipeIngredient.recipeId, id))),
    );
    expect(await labelFoods(a, id)).toEqual({
      foods: [],
      unmatched: ['1 tbsp corn syrup'],
      unchecked: [],
    });
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const { main, corn } = await setup(a);
    const syrup = (await labelFoods(a, main.id)).foods.find((f) => f.name === 'corn syrup')!;
    await setLabelCheck(a, syrup.foodId, corn.id, true);
    await addAllergen(b, { key: 'corn', level: 'avoid' });
    const [bCorn] = await listAllergens(b);
    const bRecipe = await createRecipe(b, {
      title: 'Pie',
      servings: 1,
      ingredientLines: ['1 cup corn syrup'],
    });
    const bSyrup = (await labelFoods(b, bRecipe.id)).foods[0]!;
    // A's mark is on A's food only, and neither household can mark with the other's rows.
    expect(bSyrup.allergens[0]!.checked).toBe(false);
    await expect(labelFoods(b, main.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setLabelCheck(b, syrup.foodId, bCorn!.id, true)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(setLabelCheck(b, bSyrup.foodId, corn.id, true)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(
      await withHousehold(b, (tx) =>
        tx.select().from(foodLabelCheck).where(eq(foodLabelCheck.householdId, a)),
      ),
    ).toEqual([]);
    await expect(
      withHousehold(b, (tx) =>
        tx
          .insert(foodLabelCheck)
          .values({ householdId: a, foodId: syrup.foodId, allergenId: corn.id }),
      ),
    ).rejects.toThrow();
  });
});
