import { and, asc, eq } from 'drizzle-orm';
import {
  brandKey,
  splitBrand,
  splitLeadingDescriptors,
  type ParsedIngredientLine,
} from '@hearth/shared';
import { householdBrand } from '../db/schema';
import { withHousehold, type Tx } from './tenant';

/** A brand a household added, beyond the ones Hearth ships. */
export interface HouseholdBrand {
  id: string;
  name: string;
}

// The household's own brands, lower case, for `splitBrand`.
export async function householdBrandsTx(tx: Tx, householdId: string): Promise<string[]> {
  const rows = await tx
    .select({ normalizedName: householdBrand.normalizedName })
    .from(householdBrand)
    .where(eq(householdBrand.householdId, householdId));
  return rows.map((r) => r.normalizedName);
}

// A parsed line with a brand at the front of its food moved into the note (D78): "Kerrygold
// unsalted butter" is unsalted butter, noted "Kerrygold".
export function moveBrandToNote(
  parsed: ParsedIngredientLine,
  brands: readonly string[],
): ParsedIngredientLine {
  const { brand, rest } = splitBrand(parsed.foodName, brands);
  if (brand === null) return parsed;
  // A descriptor the brand stood in front of goes too: "Kerrygold organic butter" is butter.
  const after = splitLeadingDescriptors(rest);
  const noted = [brand, after.descriptors, parsed.note].filter((p) => p !== null && p !== '');
  return { ...parsed, foodName: after.rest, note: noted.join(', ') };
}

export async function listBrands(householdId: string): Promise<HouseholdBrand[]> {
  return withHousehold(householdId, (tx) =>
    tx
      .select({ id: householdBrand.id, name: householdBrand.name })
      .from(householdBrand)
      .where(eq(householdBrand.householdId, householdId))
      .orderBy(asc(householdBrand.normalizedName)),
  );
}

// Add a brand; adding one the household has already is harmless.
export async function addBrand(householdId: string, name: string): Promise<void> {
  const shown = name
    .split(' ')
    .filter((w) => w !== '')
    .join(' ');
  await withHousehold(householdId, (tx) =>
    tx
      .insert(householdBrand)
      .values({ householdId, name: shown, normalizedName: brandKey(shown) })
      .onConflictDoNothing(),
  );
}

export async function removeBrand(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(householdBrand)
      .where(and(eq(householdBrand.householdId, householdId), eq(householdBrand.id, id)))
      .returning({ id: householdBrand.id });
    return deleted.length > 0;
  });
}
