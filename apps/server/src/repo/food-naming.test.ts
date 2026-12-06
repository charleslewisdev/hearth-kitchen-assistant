import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { foodMergeDismissal, householdBrand } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe, getRecipe } from './recipes';
import { dismissMergeSuggestion, listFoods, mergeFoods, mergeSuggestions } from './foods';
import { addBrand, listBrands, removeBrand } from './brands';
import { addManualItem } from './shopping';

const names = async (h: string) => (await listFoods(h)).map((f) => f.normalizedName).sort();

describe('food naming (D77)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('files brands and how a food was raised under the plain food, with the words in the note', async () => {
    const a = await createHousehold();
    const { id } = await createRecipe(a, {
      title: 'Brunch',
      servings: 2,
      ingredientLines: [
        '6 pasture-raised eggs',
        '2 tbsp Kerrygold butter',
        '1 cup unsalted butter',
      ],
    });
    expect(await names(a)).toEqual(['butter', 'egg', 'unsalted butter']);
    const recipe = await getRecipe(a, id);
    expect(recipe!.ingredients.map((i) => i.note)).toEqual(['pasture-raised', 'Kerrygold', null]);
  });

  it('uses the household’s own brands, on recipes and typed staples', async () => {
    const a = await createHousehold();
    await addBrand(a, '  Acme   Farms ');
    expect((await listBrands(a)).map((b) => b.name)).toEqual(['Acme Farms']);
    await addBrand(a, 'acme farms');
    expect(await listBrands(a)).toHaveLength(1);
    await createRecipe(a, {
      title: 'Milk',
      servings: 1,
      ingredientLines: ['1 cup Acme Farms milk'],
    });
    const typed = await addManualItem(a, 'Acme Farms cream');
    expect(typed).toMatchObject({ name: 'cream', note: 'Acme Farms' });
    expect(await names(a)).toEqual(['cream', 'milk']);
  });

  it('suggests merging foods that look alike into the plainest, and not again once dismissed', async () => {
    const a = await createHousehold();
    // Foods as an older parser named them, made through the typed-staple path's own names.
    await createRecipe(a, {
      title: 'One',
      servings: 1,
      ingredientLines: ['2 eggs', '1 cup egg whites'],
    });
    await withHousehold(a, async (tx) => {
      const { food } = await import('../db/schema');
      await tx.insert(food).values([
        { householdId: a, name: 'pasture-raised eggs', normalizedName: 'pasture-raised egg' },
        { householdId: a, name: 'eggs, medium', normalizedName: 'eggs, medium' },
      ]);
    });
    const suggestions = await mergeSuggestions(a);
    expect(suggestions.map((s) => [s.from.name, s.into.name]).sort()).toEqual([
      ['eggs, medium', 'eggs'],
      ['pasture-raised eggs', 'eggs'],
    ]);

    const medium = suggestions.find((s) => s.from.name === 'eggs, medium')!;
    await dismissMergeSuggestion(a, medium.from.id, medium.into.id);
    await dismissMergeSuggestion(a, medium.from.id, medium.into.id);
    const pasture = (await mergeSuggestions(a)).map((s) => s.from.name);
    expect(pasture).toEqual(['pasture-raised eggs']);

    const left = (await mergeSuggestions(a))[0]!;
    await mergeFoods(a, left.from.id, left.into.id);
    expect(await mergeSuggestions(a)).toEqual([]);
  });

  it('household B cannot see or change household A’s brands or dismissals', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await addBrand(a, 'Acme Farms');
    const [brand] = await listBrands(a);
    expect(await listBrands(b)).toEqual([]);
    expect(await removeBrand(b, brand!.id)).toBe(false);
    expect(await listBrands(a)).toHaveLength(1);

    await createRecipe(a, { title: 'One', servings: 1, ingredientLines: ['2 eggs', '1 cup milk'] });
    const [egg, milk] = await listFoods(a);
    await expect(dismissMergeSuggestion(b, egg!.id, milk!.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const raw = await withHousehold(b, async (tx) => [
      ...(await tx.select().from(householdBrand).where(eq(householdBrand.householdId, a))),
      ...(await tx.select().from(foodMergeDismissal).where(eq(foodMergeDismissal.householdId, a))),
    ]);
    expect(raw).toEqual([]);
    // A brand from B never touches A's names.
    await addBrand(b, 'Hill Dairy');
    await createRecipe(a, {
      title: 'Two',
      servings: 1,
      ingredientLines: ['1 cup Hill Dairy cream'],
    });
    expect(await names(a)).toContain('hill dairy cream');
  });
});
