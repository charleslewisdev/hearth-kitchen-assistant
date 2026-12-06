import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { householdAllergen, householdAllergenWord } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe } from './recipes';
import {
  addAllergen,
  addAllergenWord,
  listAllergens,
  recipeAllergens,
  removeAllergen,
  setAllergenLevel,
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
    const lines = await recipeAllergens(a, id);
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
    const { id } = await createRecipe(a, {
      title: 'Roast',
      servings: 2,
      ingredientLines: ['1 tsp black peppercorns', '1 eggplant'],
    });
    expect(await recipeAllergens(a, id)).toEqual([]);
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
    expect((await recipeAllergens(a, id)).map((l) => l.hits[0]!.label)).toEqual(['Corn', 'Mango']);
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
    const lines = await recipeAllergens(a, id);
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
    expect((await recipeAllergens(a, id))[0]!.hits[0]!.level).toBe('check');
    await removeAllergen(a, sesame!.id);
    expect(await recipeAllergens(a, id)).toEqual([]);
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
    expect(await recipeAllergens(b, bRecipe.id)).toEqual([]);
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
