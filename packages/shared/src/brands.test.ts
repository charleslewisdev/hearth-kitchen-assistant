import { describe, it, expect } from 'vitest';
import { splitBrand } from './brands';

describe('splitBrand (D78)', () => {
  it.each([
    ['Kerrygold unsalted butter', 'Kerrygold', 'unsalted butter'],
    ['Philadelphia cream cheese', 'Philadelphia', 'cream cheese'],
    ['Diamond Crystal kosher salt', 'Diamond Crystal', 'kosher salt'],
    ["Bob's Red Mill rolled oats", "Bob's Red Mill", 'rolled oats'],
    ['Better Than Bouillon chicken base', 'Better Than Bouillon', 'chicken base'],
  ])('%j has brand %j', (name, brand, rest) => {
    expect(splitBrand(name)).toEqual({ brand, rest });
  });

  it('leaves a name without a brand, and a name that is only a brand, alone', () => {
    expect(splitBrand('unsalted butter')).toEqual({ brand: null, rest: 'unsalted butter' });
    expect(splitBrand('Kerrygold')).toEqual({ brand: null, rest: 'Kerrygold' });
  });

  it('keeps a brand that is what the food is, or stands before a bare generic word', () => {
    expect(splitBrand('Karo light corn syrup').rest).toBe('Karo light corn syrup');
    expect(splitBrand('Almond Breeze milk').brand).toBeNull();
    expect(splitBrand('Acme syrup', ['acme'])).toEqual({ brand: null, rest: 'Acme syrup' });
    expect(splitBrand('Acme maple syrup', ['acme']).rest).toBe('maple syrup');
  });

  it('matches curly apostrophes and extra spaces', () => {
    expect(splitBrand('Rao’s marinara')).toEqual({ brand: 'Rao’s', rest: 'marinara' });
    expect(splitBrand('Acme  Farms milk', ['acme   farms']).rest).toBe('milk');
  });

  it('takes a household’s own brands too', () => {
    expect(splitBrand('Acme Farms milk', ['acme farms'])).toEqual({
      brand: 'Acme Farms',
      rest: 'milk',
    });
  });

  it('stays fast on a very long name', () => {
    const started = performance.now();
    splitBrand('word '.repeat(50_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
