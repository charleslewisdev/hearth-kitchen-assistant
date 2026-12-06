import { describe, it, expect } from 'vitest';
import { ALLERGENS, findAllergens, type AllergenKey, type AllergenToFind } from './allergens';

const find = (key: AllergenKey, level: 'avoid' | 'check' = 'avoid', words: string[] = []) =>
  ({ label: ALLERGENS[key].label, level, key, words }) satisfies AllergenToFind;

const hit = (text: string, key: AllergenKey) => findAllergens(text, [find(key)]).length > 0;

describe('findAllergens (D66)', () => {
  it.each<[string, AllergenKey]>([
    ['2 tbsp Peanuts, chopped', 'peanut'],
    ['1 tbsp arachis oil', 'peanut'],
    ['1/2 cup slivered almonds', 'tree-nut'],
    ['1 cup whole milk', 'milk'],
    ['2 tbsp unsalted butter', 'milk'],
    ['1 cup half-and-half', 'milk'],
    ['3 large eggs', 'egg'],
    ['2 cups all-purpose flour', 'wheat'],
    ['1/4 cup soy sauce', 'wheat'],
    ['1/4 cup soy sauce', 'soy'],
    ['4 anchovies', 'fish'],
    ['1 tbsp Worcestershire sauce', 'fish'],
    ['1 lb shrimp, peeled', 'shellfish'],
    ['2 tbsp oyster sauce', 'shellfish'],
    ['1 tbsp tahini', 'sesame'],
    ['1/2 cup light corn syrup', 'corn'],
    ['1 cup high-fructose corn syrup', 'corn'],
    ['2 tbsp corn-starch', 'corn'],
    ['1 tbsp cornstarch', 'corn'],
    ['1 cup masa harina', 'corn'],
  ])('finds %j as %s', (text, key) => {
    expect(hit(text, key)).toBe(true);
  });

  it.each<[string, AllergenKey]>([
    ['1 eggplant, cubed', 'egg'],
    ['1/2 tsp nutmeg', 'tree-nut'],
    ['1 cup coconut milk', 'milk'],
    ['1/2 tsp cream of tartar', 'milk'],
    ['2 tbsp peanut butter', 'milk'],
    ['1 tbsp black peppercorns', 'corn'],
    ['1 lb corned beef', 'corn'],
    ['1 cup almond flour', 'wheat'],
    ['1 can water chestnuts', 'tree-nut'],
    ['8 oz oyster mushrooms', 'shellfish'],
    ['1 tbsp buckwheat', 'wheat'],
    ['2 tbsp tamari', 'wheat'],
  ])('does not find %j as %s', (text, key) => {
    expect(hit(text, key)).toBe(false);
  });

  it('reports the level and the words that named it', () => {
    expect(
      findAllergens('1 tbsp cornstarch and 1 cup corn syrup', [find('corn', 'check')]),
    ).toEqual([{ label: 'Corn', level: 'check', words: ['cornstarch', 'corn syrup'] }]);
  });

  it('finds a word the household added, on a known allergen or one of its own', () => {
    expect(findAllergens('1 tsp dextrose', [find('corn', 'avoid', ['dextrose'])])).toHaveLength(1);
    const mango: AllergenToFind = { label: 'Mango', level: 'avoid', key: null, words: ['mango'] };
    expect(findAllergens('1 ripe Mango, diced', [mango])).toEqual([
      { label: 'Mango', level: 'avoid', words: ['mango'] },
    ]);
  });

  it('throws for an allergen Hearth does not know, rather than finding nothing', () => {
    expect(() =>
      findAllergens('1 cup milk', [{ label: 'X', level: 'avoid', key: 'not-a-key', words: [] }]),
    ).toThrow();
  });

  it('stays fast on long hostile text', () => {
    const hostile = `${'corn-'.repeat(20_000)}${'a '.repeat(20_000)}${'peanut butter '.repeat(5_000)}`;
    const all = (Object.keys(ALLERGENS) as AllergenKey[]).map((k) => find(k));
    const started = performance.now();
    findAllergens(hostile, all);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
