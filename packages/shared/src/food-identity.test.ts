import { describe, it, expect } from 'vitest';
import { foodIdentity } from './food-identity';
import { normalizeFoodName } from './food-name';

describe('foodIdentity (D78)', () => {
  it.each([
    ['pasture-raised eggs', 'egg'],
    ['eggs, medium', 'egg'],
    ['Large Eggs', 'egg'],
    ['Kerrygold butter', 'butter'],
    ['Kerrygold unsalted butter', 'unsalted butter'],
    ['organic chicken breast', 'chicken breast'],
    ['fresh parsley', 'parsley'],
    ['organic Kerrygold butter', 'butter'],
    ['Kerrygold organic butter', 'butter'],
  ])('%j is %j', (name, identity) => {
    expect(foodIdentity(name)).toBe(identity);
  });

  it.each(['egg whites', 'cream cheese', 'sweet potato', 'unsalted butter', 'smoked salmon'])(
    'keeps %j its own food',
    (name) => {
      expect(foodIdentity(name)).toBe(normalizeFoodName(name));
    },
  );

  it('keeps what follows a comma when it says what kind', () => {
    expect(foodIdentity('oil, olive')).not.toBe(foodIdentity('oil, canola'));
    expect(foodIdentity('rice, brown')).not.toBe('rice');
  });

  it('uses a household’s brands', () => {
    expect(foodIdentity('Acme Farms milk', ['acme farms'])).toBe('milk');
  });
});
