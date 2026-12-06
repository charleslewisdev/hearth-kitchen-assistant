import { describe, it, expect } from 'vitest';
import {
  ALLERGENS,
  allergenKeyForName,
  allergenWordProblem,
  findAllergens,
  type AllergenKey,
  type AllergenToFind,
} from './allergens';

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
    ['1 red bell pepper, corn and onion, diced', 'corn'],
    ['2 cups pepper corn relish', 'corn'],
    ['oyster, mushrooms', 'shellfish'],
    ['1 diced apple, butter for the pan', 'milk'],
    ['rice; milk to thin', 'milk'],
    ['2eggs, beaten', 'egg'],
    ['1 cup half & half', 'milk'],
    ['1/4 cup ketchup', 'corn'],
    ['4 oz surimi', 'shellfish'],
    ['2 tbsp hoisin', 'soy'],
    ['contains dairy', 'milk'],
    ['crustacean shells', 'shellfish'],
    ['whole milk\u00b2', 'milk'],
    ['8 oz shrimp1', 'shellfish'],
    ['light corn syrup\u00b2', 'corn'],
    ['2 tbsp tamari', 'wheat'],
    ['1 cup shell-fish stock', 'shellfish'],
    ['1/2 cup pea-nuts', 'peanut'],
    ['1/2 cup chopped nuts', 'tree-nut'],
    ['1 bag frozen seafood medley', 'shellfish'],
    ['1 can sweetcorn', 'corn'],
    ['2 tbsp HFCS', 'corn'],
    ['1 cup glucose syrup', 'corn'],
    ['1 cup powdered sugar', 'corn'],
    ['1/2 cup lemon curd', 'milk'],
    ['8 oz crabmeat', 'shellfish'],
    ['2 swordfish steaks', 'fish'],
    ['1 tbsp pea\u00adnut oil', 'peanut'],
    ['2 cups \ufb02our', 'wheat'],
    ['1 cup \uff2d\uff29\uff2c\uff2b', 'milk'],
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

  it('reports an allergen Hearth does not know as not checked, rather than finding nothing', () => {
    expect(
      findAllergens('1 cup rice', [{ label: 'X', level: 'avoid', key: 'not-a-key', words: [] }]),
    ).toEqual([{ label: 'X', level: 'avoid', words: [], unchecked: true }]);
  });

  it('matches a household word given in the plural against the singular, and the reverse', () => {
    expect(findAllergens('1 cashew', [find('corn', 'avoid', ['cashews'])])).toHaveLength(1);
    expect(findAllergens('3 Tbsp dextroses', [find('corn', 'avoid', ['dextrose'])])).toHaveLength(
      1,
    );
  });

  it('knows an allergen typed any way', () => {
    expect(allergenKeyForName('Tree nuts')).toBe('tree-nut');
    expect(allergenKeyForName('Peanuts')).toBe('peanut');
    expect(allergenKeyForName('Eggs')).toBe('egg');
    expect(allergenKeyForName('dairy')).toBe('milk');
    expect(allergenKeyForName('Sesame seeds')).toBe('sesame');
    expect(allergenKeyForName('Mustard')).toBeNull();
    // Wheat does not cover barley or rye: gluten stays the household's own, found by its name.
    expect(allergenKeyForName('Gluten')).toBeNull();
  });

  it('says why a household word could never match', () => {
    expect(allergenWordProblem('dextrose')).toBeNull();
    expect(allergenWordProblem('crème fraîche')).toBeNull();
    expect(allergenWordProblem('+++')).not.toBeNull();
    expect(allergenWordProblem('a b c d e f g')).not.toBeNull();
    expect(allergenWordProblem('落花生')).not.toBeNull();
    expect(allergenWordProblem('œufs')).not.toBeNull();
  });

  it('stays fast on long hostile text', () => {
    const hostile = `${'corn-'.repeat(20_000)}${'a '.repeat(20_000)}${'peanut butter '.repeat(5_000)}`;
    const all = (Object.keys(ALLERGENS) as AllergenKey[]).map((k) => find(k));
    const started = performance.now();
    findAllergens(hostile, all);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe('levels for single words', () => {
  const corn = (wordLevels: Record<string, 'avoid' | 'check' | 'ignore'>): AllergenToFind => ({
    label: 'Corn',
    level: 'avoid',
    key: 'corn',
    words: [],
    wordLevels,
  });
  const levels = {
    cornstarch: 'check',
    'baking powder': 'ignore',
    'powdered sugar': 'check',
  } as const;

  it('ignores a trace word, and warns at check for a word set to check', () => {
    expect(findAllergens('2 tsp baking powder', [corn(levels)])).toEqual([]);
    expect(findAllergens('1 tbsp cornstarch', [corn(levels)])).toEqual([
      { label: 'Corn', level: 'check', words: ['cornstarch'] },
    ]);
  });

  it('warns at the strictest level among the words that matched', () => {
    expect(findAllergens('1 tbsp cornstarch and 1 cup light corn syrup', [corn(levels)])).toEqual([
      { label: 'Corn', level: 'avoid', words: ['cornstarch', 'corn syrup'] },
    ]);
  });

  it('does not let an ignored phrase uncover a shorter word inside it', () => {
    expect(findAllergens('1 cup corn syrup', [corn({ 'corn syrup': 'ignore' })])).toEqual([]);
  });

  it('matches a word given a level in any plural form', () => {
    expect(findAllergens('2 tsp baking powders', [corn(levels)])).toEqual([]);
  });
});

describe('word levels: spellings, duplicates and exclusions', () => {
  const corn = (
    wordLevels: Record<string, 'avoid' | 'check' | 'ignore'>,
    level: 'avoid' | 'check' = 'avoid',
    words: string[] = [],
  ): AllergenToFind => ({ label: 'Corn', level, key: 'corn', words, wordLevels });

  it('carries a level to the other spellings of the same ingredient', () => {
    const c = corn({ 'corn syrup': 'avoid' }, 'check');
    for (const text of ['1 cup cornsyrup', '2 tbsp HFCS', '1/2 cup Karo syrup', 'glucose syrup']) {
      expect(findAllergens(text, [c])[0]?.level).toBe('avoid');
    }
  });

  it('lets the stricter level win where two words meet on one spelling', () => {
    expect(
      findAllergens('1 cup corn syrup', [corn({ 'corn syrup': 'avoid', 'corn-syrup': 'ignore' })]),
    ).toEqual([{ label: 'Corn', level: 'avoid', words: ['corn syrup'] }]);
    expect(
      findAllergens('1 cup corn syrup', [corn({ 'corn syrup': 'avoid', 'corn syrups': 'ignore' })]),
    ).toHaveLength(1);
  });

  it('finds a word the household asked for even when Hearth excludes it', () => {
    expect(findAllergens('1 lb corned beef', [corn({}, 'avoid', ['corned beef'])])).toHaveLength(1);
  });

  it('keeps two households with look-alike words apart in its cache', () => {
    const a = corn({ karo: 'avoid', b: 'check' }, 'avoid', ['a']);
    const b = corn({ 'karo=avoid\u0001b': 'check' }, 'avoid', ['a']);
    findAllergens('x', [b]);
    expect(findAllergens('1 cup karo', [a])[0]?.level).toBe('avoid');
  });
});
