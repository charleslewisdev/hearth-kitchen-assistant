import { describe, it, expect } from 'vitest';
import { ALLERGEN_SWAPS, swapSuggestions } from './allergen-swaps';
import { isAllergenKey } from './allergens';

describe('swapSuggestions (D81)', () => {
  it('offers swaps for a food under the allergen that named it', () => {
    expect(swapSuggestions('cornstarch', ['corn'])).toEqual([
      'arrowroot',
      'tapioca starch',
      'potato starch',
    ]);
    expect(swapSuggestions('Unsalted Butter', ['milk'])).toEqual(['plant butter', 'olive oil']);
  });

  it('gathers swaps across allergens, each once', () => {
    expect(swapSuggestions('soy sauce', ['wheat', 'soy'])).toEqual(['tamari', 'coconut aminos']);
  });

  it('takes the food by its last words, and an exact entry first', () => {
    expect(swapSuggestions('almond milk', ['tree-nut', 'milk'])).toEqual(['oat milk']);
    expect(swapSuggestions('cream of tartar', ['milk'])).toEqual([]);
    expect(swapSuggestions('egg noodles', ['egg', 'wheat'])).toEqual([]);
    expect(swapSuggestions('peanut butter', ['peanut'])).toEqual(['sunflower seed butter']);
  });

  it('offers nothing for another allergen, an unknown food or part of a word', () => {
    expect(swapSuggestions('cornstarch', ['milk'])).toEqual([]);
    expect(swapSuggestions('quinoa', ['corn'])).toEqual([]);
    expect(swapSuggestions('buttermilk', ['milk'])).toEqual(['oat milk with lemon juice']);
    expect(swapSuggestions('', ['corn'])).toEqual([]);
  });

  it('names only allergens Hearth knows', () => {
    for (const entry of ALLERGEN_SWAPS) expect(isAllergenKey(entry.allergen)).toBe(true);
  });

  it('stays fast on a long hostile name', () => {
    const start = performance.now();
    swapSuggestions(`${'butter '.repeat(20000)}x`, ['milk', 'corn', 'wheat']);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
