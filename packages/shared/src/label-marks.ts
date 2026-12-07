import { normalizeFoodName } from './food-name';
import { parseIngredientLine } from './ingredient';

/** A food whose label the household reads for some allergens (D80). */
export interface LabelMark {
  foodId: string;
  normalizedName: string;
  labels: readonly string[];
}

/**
 * The allergens to read the label for on a line typed onto the list, worked out on the phone so
 * a line added offline says "Check label" before the server has seen it (D80). A marked food
 * counts when the typed food is it, or names it as whole words ("Acme corn syrup" holds "corn
 * syrup"): warning on a near match is the safe mistake. No pattern runs over the typed text.
 */
export function labelsForTypedLine(text: string, marks: readonly LabelMark[]): string[] {
  if (marks.length === 0) return [];
  const parsed = parseIngredientLine(text);
  const typed = normalizeFoodName(parsed.foodName || text);
  if (typed === '') return [];
  const padded = ` ${typed} `;
  const out: string[] = [];
  for (const mark of marks) {
    if (mark.normalizedName === '') continue;
    if (typed !== mark.normalizedName && !padded.includes(` ${mark.normalizedName} `)) continue;
    for (const label of mark.labels) if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** The allergens marked on a food the list already knows by id. */
export function labelsForFood(foodId: string, marks: readonly LabelMark[]): string[] {
  return [...(marks.find((m) => m.foodId === foodId)?.labels ?? [])];
}
