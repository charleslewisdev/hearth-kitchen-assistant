import { describe, it, expect } from 'vitest';
import { defaultBuyUnit, inBuyUnits, type BuyUnit } from './buy-unit';

const head: BuyUnit = { unit: 'head', size: 10, of: 'clove' };
const dozen: BuyUnit = { unit: 'dozen', size: 12, of: null };
const pkg: BuyUnit = { unit: 'package', size: 2, of: 'cup' };

describe('inBuyUnits (D77)', () => {
  it('rounds the summed amount up to whole buy units', () => {
    expect(inBuyUnits(8, 'clove', head)).toEqual({ quantity: 1, unit: 'head' });
    expect(inBuyUnits(10, 'clove', head)).toEqual({ quantity: 1, unit: 'head' });
    expect(inBuyUnits(11, 'clove', head)).toEqual({ quantity: 2, unit: 'head' });
    expect(inBuyUnits(3, null, dozen)).toEqual({ quantity: 1, unit: 'dozen' });
    expect(inBuyUnits(18, null, dozen)).toEqual({ quantity: 2, unit: 'dozen' });
  });

  it('converts within a unit family before rounding', () => {
    expect(inBuyUnits(8, 'tbsp', pkg)).toEqual({ quantity: 1, unit: 'package' });
    expect(inBuyUnits(3, 'cup', pkg)).toEqual({ quantity: 2, unit: 'package' });
  });

  it('does not buy a second unit for float noise', () => {
    expect(inBuyUnits(0.1 + 0.2 + 1.7, 'cup', pkg)).toEqual({ quantity: 1, unit: 'package' });
  });

  it('leaves amounts that cannot convert, or have nothing to convert, as they are', () => {
    expect(inBuyUnits(1, 'cup', head)).toBeNull();
    expect(inBuyUnits(2, 'clove', null)).toBeNull();
    expect(inBuyUnits(null, 'clove', head)).toBeNull();
    expect(inBuyUnits(2, 'head', head)).toBeNull();
    expect(inBuyUnits(2, 'lb', dozen)).toBeNull();
  });
});

describe('defaultBuyUnit', () => {
  it.each([
    ['garlic', 'head'],
    ['Eggs', 'dozen'],
    ['Fresh Parsley', 'bunch'],
    ['parsley', 'bunch'],
    ['cilantro', 'bunch'],
    ['fresh cilantro', 'bunch'],
    ['butter', 'package'],
    ['Unsalted Butter', 'package'],
  ])('suggests a buy unit for %j', (name, unit) => {
    expect(defaultBuyUnit(name)?.unit).toBe(unit);
  });

  it('knows a few foods by their normalized name', () => {
    expect(defaultBuyUnit('Eggs')).toEqual(dozen);
    expect(defaultBuyUnit('flour')).toBeNull();
  });
});
