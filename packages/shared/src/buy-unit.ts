import { normalizeFoodName } from './food-name';
import { unitFactor } from './unit-family';
import type { CanonicalUnit } from './units';

/**
 * How a store sells a food (D77): `size` of `of` make one `unit`. A head of garlic is about 10
 * cloves (`{ unit: 'head', size: 10, of: 'clove' }`); a dozen eggs is 12 whole ones (`of: null`).
 */
export interface BuyUnit {
  unit: string;
  size: number;
  of: string | null;
}

/** The units a food can be bought by: what a shelf holds whole. */
export const BUY_UNITS: readonly CanonicalUnit[] = [
  'head',
  'bunch',
  'dozen',
  'package',
  'stick',
  'can',
  'jar',
  'box',
  'bag',
  'bottle',
  'packet',
];

/**
 * A list amount in the food's buy unit, rounded up to whole ones, or null when it stays in its
 * recipe unit: no amount, no buy unit, already in it, or a unit that does not convert (a cup of
 * garlic is not a number of heads). The amount is the sum on the list, so 4 cloves and 4 cloves
 * make one head, not two.
 */
export function inBuyUnits(
  quantity: number | null,
  unit: string | null,
  buy: BuyUnit | null,
): { quantity: number; unit: string } | null {
  if (quantity === null || quantity <= 0 || buy === null || !(buy.size > 0)) return null;
  if (unit === buy.unit) return null;
  let inOf: number | null = null;
  if (unit === buy.of) inOf = quantity;
  else if (unit !== null && buy.of !== null) {
    const factor = unitFactor(unit, buy.of);
    inOf = factor === null ? null : quantity * factor;
  }
  if (inOf === null) return null;
  // A hair of float noise (3 × 0.1 cup) must not buy a second bunch.
  return { quantity: Math.max(1, Math.ceil(inOf / buy.size - 1e-9)), unit: buy.unit };
}

/**
 * Buy units most kitchens would agree on, offered for a new food so the cook rarely sets one by
 * hand. Keys are normalized food names; sizes are a typical store's, rounded the cook's way.
 */
const DEFAULT_BUY_UNITS: Record<string, BuyUnit> = {
  garlic: { unit: 'head', size: 10, of: 'clove' },
  egg: { unit: 'dozen', size: 12, of: null },
  parsley: { unit: 'bunch', size: 1, of: 'cup' },
  'fresh parsley': { unit: 'bunch', size: 1, of: 'cup' },
  cilantro: { unit: 'bunch', size: 1, of: 'cup' },
  'fresh cilantro': { unit: 'bunch', size: 1, of: 'cup' },
  butter: { unit: 'package', size: 2, of: 'cup' },
  'unsalted butter': { unit: 'package', size: 2, of: 'cup' },
};

/** The default buy unit for a food name, or null. */
export function defaultBuyUnit(foodName: string): BuyUnit | null {
  return DEFAULT_BUY_UNITS[normalizeFoodName(foodName)] ?? null;
}
