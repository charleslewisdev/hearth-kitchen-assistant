import { describe, it, expect } from 'vitest';
import { foodIdentity } from './food-identity';
import { normalizeFoodName } from './food-name';

describe('foodIdentity (D77)', () => {
  it.each([
    ['pasture-raised eggs', 'egg'],
    ['eggs, medium', 'egg'],
    ['Large Eggs', 'egg'],
    ['Kerrygold butter', 'butter'],
    ['Kerrygold unsalted butter', 'unsalted butter'],
    ['organic chicken breast', 'chicken breast'],
    ['fresh parsley', 'parsley'],
  ])('%j is %j', (name, identity) => {
    expect(foodIdentity(name)).toBe(identity);
  });

  it.each(['egg whites', 'cream cheese', 'sweet potato', 'unsalted butter', 'smoked salmon'])(
    'keeps %j its own food',
    (name) => {
      expect(foodIdentity(name)).toBe(normalizeFoodName(name));
    },
  );

  it('uses a household’s brands', () => {
    expect(foodIdentity('Acme Farms milk', ['acme farms'])).toBe('milk');
  });
});
