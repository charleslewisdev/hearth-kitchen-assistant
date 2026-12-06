import { splitBrand } from './brands';
import { normalizeFoodName } from './food-name';
import { splitLeadingDescriptors } from './ingredient-words';

/**
 * What a food is once its brand, its size, freshness and preparation words, how it was raised,
 * and anything after a comma are set aside (D77): "Kerrygold butter", "pasture-raised eggs" and
 * "eggs, medium" are butter, egg and egg. Two foods with the same identity look alike, and Hearth
 * suggests merging them. Words that change what you buy stay, so "unsalted butter" is not butter.
 */
export function foodIdentity(name: string, brands: readonly string[] = []): string {
  const comma = name.indexOf(',');
  const head = comma === -1 ? name : name.slice(0, comma);
  const { rest } = splitBrand(head.trim(), brands);
  return normalizeFoodName(splitLeadingDescriptors(normalizeFoodName(rest)).rest);
}
