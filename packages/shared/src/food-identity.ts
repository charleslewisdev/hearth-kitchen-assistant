import { splitBrand } from './brands';
import { normalizeFoodName } from './food-name';
import { splitLeadingDescriptors } from './ingredient-words';

/**
 * What a food is once its brand, its size, freshness and preparation words, how it was raised,
 * and anything after a comma are set aside (D78): "Kerrygold butter", "pasture-raised eggs" and
 * "eggs, medium" are butter, egg and egg. Two foods with the same identity look alike, and Hearth
 * suggests merging them. Words that change what you buy stay, so "unsalted butter" is not butter.
 */
export function foodIdentity(name: string, brands: readonly string[] = []): string {
  // After a comma, only size or freshness words are set aside ("eggs, medium"); a name such as
  // "oil, olive" keeps its tail, which is what kind of oil it is.
  const comma = name.indexOf(',');
  const tail = comma === -1 ? '' : normalizeFoodName(name.slice(comma + 1));
  const head =
    // The splitter never takes a name's last word, so the tail is tried before a stand-in one.
    comma === -1 || splitLeadingDescriptors(`${tail} x`).rest !== 'x'
      ? name.replaceAll(',', ' ')
      : name.slice(0, comma);
  // Descriptors, the brand, then descriptors again, so "organic Acme butter" and "Acme organic
  // butter" are both butter.
  const before = splitLeadingDescriptors(normalizeFoodName(head)).rest;
  const { rest } = splitBrand(before, brands);
  return normalizeFoodName(splitLeadingDescriptors(normalizeFoodName(rest)).rest);
}
