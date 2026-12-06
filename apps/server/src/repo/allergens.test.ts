import { describe, it, expect, beforeEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { householdAllergen, householdAllergenWord, recipeIngredient } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe } from './recipes';
import {
  addAllergen,
  addAllergenWord,
  listAllergens,
  recipeAllergens,
  removeAllergen,
  setAllergenLevel,
  setAllergenWordLevel,
} from './allergens';
import { addEntry, getWeek } from './plan';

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

    await addEntry(a, { date: WED, meal: 'dinner', recipeId: id, servings: 4 });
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
    await addEntry(a, { date: WED, meal: 'lunch', recipeId: p.id, servings: 1 });
    await addEntry(a, { date: WED, meal: 'dinner', recipeId: b.id, servings: 1 });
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
    await addEntry(a, { date: WED, meal: 'dinner', recipeId: id, servings: 1 });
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
