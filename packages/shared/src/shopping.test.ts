import { describe, it, expect } from 'vitest';
import { isNeverBought, itemMergeKey, quantityToBuy, STARTER_STAPLES } from './shopping';
import { normalizeFoodName } from './food-name';
import { parseIngredientLine } from './ingredient';

const base = { foodId: 'f1', unit: 'cup', quantity: 1 };

describe('itemMergeKey', () => {
  it('same food + same unit + real quantity share a key', () => {
    expect(itemMergeKey(base)).toBe(itemMergeKey({ ...base, quantity: 2 }));
  });
  it('different unit -> different key', () => {
    expect(itemMergeKey(base)).not.toBe(itemMergeKey({ ...base, unit: 'g' }));
  });
  it('different food -> different key', () => {
    expect(itemMergeKey(base)).not.toBe(itemMergeKey({ ...base, foodId: 'f2' }));
  });
  it('null unit is mergeable with itself but distinct from a named unit', () => {
    expect(itemMergeKey({ ...base, unit: null })).toBe(itemMergeKey({ foodId: 'f1', unit: null, quantity: 5 }));
    expect(itemMergeKey({ ...base, unit: null })).not.toBe(itemMergeKey(base));
  });
  it('null quantity ("to taste") never merges', () => {
    expect(itemMergeKey({ ...base, quantity: null })).toBeNull();
  });
  it('unmatched food (null foodId) never merges', () => {
    expect(itemMergeKey({ ...base, foodId: null })).toBeNull();
  });
});

describe('isNeverBought', () => {
  it.each(['water', 'Water', 'waters', ' water '])('keeps %j off the list', (name) => {
    expect(isNeverBought(name)).toBe(true);
  });

  it.each(['boiling water', 'warm tap water', 'ice cold water', 'hot water'])(
    'keeps a Food saved before descriptors were stripped, %j, off the list',
    (name) => {
      expect(isNeverBought(name)).toBe(true);
    },
  );

  it.each([
    'sparkling water',
    'coconut water',
    'rose water',
    'tonic water',
    'watercress',
    'watermelon',
    'salt',
    '',
  ])('buys %j', (name) => {
    expect(isNeverBought(name)).toBe(false);
  });
});

describe('quantityToBuy', () => {
  it('buys the high end of a range', () => {
    expect(quantityToBuy(2, 3)).toBe(3);
  });
  it('buys a single amount as it is', () => {
    expect(quantityToBuy(2, null)).toBe(2);
  });
  it('buys nothing measured for a line with no amount', () => {
    expect(quantityToBuy(null, null)).toBeNull();
    expect(quantityToBuy(null, 3)).toBeNull();
  });
});

describe('STARTER_STAPLES', () => {
  it('holds normalized names, since foods match on their normalized name', () => {
    for (const name of STARTER_STAPLES) expect(normalizeFoodName(name)).toBe(name);
  });

  it.each([
    '1 tsp kosher salt',
    '1/2 tsp freshly ground black pepper',
    '2 tbsp extra-virgin olive oil',
    'salt and pepper to taste',
    '1 tsp fine sea salt',
  ])('covers the common spelling in "%s"', (line) => {
    expect(STARTER_STAPLES).toContain(normalizeFoodName(parseIngredientLine(line).foodName));
  });
});
