import type { AllergenKey } from './allergens';
import { normalizeFoodName } from './food-name';

/**
 * Swaps a cook might make for a food that carries an allergen (D66's second move, D81): a seeded
 * table anyone can extend (D64). Each entry names the allergen, the foods it applies to, and
 * what to use instead, at the same amount unless the cook changes it. The server drops any
 * suggestion that names one of the household's own allergens, so a list here never needs to know
 * which others a household avoids.
 */
export interface AllergenSwap {
  allergen: AllergenKey;
  foods: readonly string[];
  instead: readonly string[];
}

export const ALLERGEN_SWAPS: readonly AllergenSwap[] = [
  {
    allergen: 'corn',
    foods: ['cornstarch', 'corn starch'],
    instead: ['arrowroot', 'tapioca starch', 'potato starch'],
  },
  {
    allergen: 'corn',
    foods: ['corn syrup', 'light corn syrup', 'dark corn syrup'],
    instead: ['golden syrup', 'maple syrup', 'honey'],
  },
  {
    allergen: 'corn',
    foods: ['powdered sugar', 'confectioners sugar', 'icing sugar'],
    instead: ['powdered sugar made with tapioca starch'],
  },
  { allergen: 'corn', foods: ['baking powder'], instead: ['corn-free baking powder'] },
  { allergen: 'corn', foods: ['corn oil'], instead: ['olive oil', 'avocado oil'] },
  { allergen: 'corn', foods: ['corn tortilla'], instead: ['flour tortilla'] },
  {
    allergen: 'milk',
    foods: ['butter', 'unsalted butter', 'salted butter'],
    instead: ['plant butter', 'olive oil'],
  },
  { allergen: 'milk', foods: ['milk', 'whole milk'], instead: ['oat milk', 'soy milk'] },
  {
    allergen: 'milk',
    foods: ['heavy cream', 'whipping cream', 'cream'],
    instead: ['coconut cream'],
  },
  {
    allergen: 'milk',
    foods: ['sour cream', 'yogurt', 'greek yogurt'],
    instead: ['coconut yogurt'],
  },
  { allergen: 'milk', foods: ['parmesan', 'parmesan cheese'], instead: ['nutritional yeast'] },
  { allergen: 'milk', foods: ['buttermilk'], instead: ['oat milk with lemon juice'] },
  { allergen: 'egg', foods: ['egg', 'large egg'], instead: ['flax egg', 'chia egg'] },
  { allergen: 'egg', foods: ['mayonnaise', 'mayo'], instead: ['egg-free mayonnaise'] },
  {
    allergen: 'wheat',
    foods: ['flour', 'all-purpose flour', 'all purpose flour'],
    instead: ['gluten-free flour blend'],
  },
  {
    allergen: 'wheat',
    foods: ['bread crumbs', 'breadcrumbs', 'panko'],
    instead: ['gluten-free bread crumbs'],
  },
  { allergen: 'wheat', foods: ['pasta', 'spaghetti', 'penne'], instead: ['rice pasta'] },
  { allergen: 'wheat', foods: ['flour tortilla'], instead: ['corn tortilla'] },
  { allergen: 'wheat', foods: ['soy sauce'], instead: ['tamari', 'coconut aminos'] },
  { allergen: 'soy', foods: ['soy sauce', 'tamari'], instead: ['coconut aminos'] },
  { allergen: 'soy', foods: ['tofu'], instead: ['chickpeas'] },
  { allergen: 'soy', foods: ['edamame'], instead: ['peas'] },
  { allergen: 'peanut', foods: ['peanut butter'], instead: ['sunflower seed butter'] },
  { allergen: 'peanut', foods: ['peanut', 'peanuts'], instead: ['toasted pumpkin seeds'] },
  { allergen: 'peanut', foods: ['peanut oil'], instead: ['sunflower oil'] },
  {
    allergen: 'tree-nut',
    foods: ['almond', 'walnut', 'pecan', 'cashew', 'pistachio', 'hazelnut'],
    instead: ['toasted pumpkin seeds', 'sunflower seeds'],
  },
  { allergen: 'tree-nut', foods: ['almond milk', 'cashew milk'], instead: ['oat milk'] },
  { allergen: 'tree-nut', foods: ['almond flour'], instead: ['oat flour'] },
  { allergen: 'fish', foods: ['fish sauce'], instead: ['coconut aminos'] },
  { allergen: 'fish', foods: ['anchovy', 'anchovies'], instead: ['capers'] },
  { allergen: 'fish', foods: ['salmon', 'cod', 'tilapia', 'tuna'], instead: ['chicken breast'] },
  {
    allergen: 'shellfish',
    foods: ['shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'crawfish'],
    instead: ['chicken thighs', 'firm tofu'],
  },
  { allergen: 'sesame', foods: ['sesame oil', 'toasted sesame oil'], instead: ['olive oil'] },
  { allergen: 'sesame', foods: ['tahini'], instead: ['sunflower seed butter'] },
  { allergen: 'sesame', foods: ['sesame seeds'], instead: ['toasted pumpkin seeds'] },
];

/**
 * What the table offers for `foodName` under each allergen key given, in table order, each once.
 * An entry that names the food exactly wins; failing any, an entry counts when the food ends with
 * its name as whole words ("unsalted butter" is butter; "almond milk" is milk, not almond; "cream
 * of tartar" is not cream). No pattern runs over the name.
 */
export function swapSuggestions(
  foodName: string,
  allergens: readonly string[],
  table: readonly AllergenSwap[] = ALLERGEN_SWAPS,
): string[] {
  const name = normalizeFoodName(foodName);
  if (name === '') return [];
  const padded = ` ${name}`;
  const fitting = table.filter((entry) => allergens.includes(entry.allergen));
  const names = (entry: AllergenSwap) =>
    entry.foods.map((f) => normalizeFoodName(f)).filter((n) => n !== '');
  const exact = fitting.filter((entry) => names(entry).includes(name));
  const chosen =
    exact.length > 0
      ? exact
      : fitting.filter((entry) => names(entry).some((n) => padded.endsWith(` ${n}`)));
  const out: string[] = [];
  for (const entry of chosen) for (const s of entry.instead) if (!out.includes(s)) out.push(s);
  return out;
}
