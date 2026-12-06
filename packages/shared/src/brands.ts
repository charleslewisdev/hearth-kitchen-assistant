/**
 * Brand names Hearth takes off the front of a food's name (D78, decided 2026-12-06): "Kerrygold
 * unsalted butter" is unsalted butter, with Kerrygold in the note, so one food holds every brand.
 * A brand is a preference, not a different food (D69).
 *
 * This is a starting list of brands that are usually followed by the food they make. A brand that
 * is itself what the food is stays off it: Karo syrup is corn syrup and Almond Breeze milk is not
 * milk, and with the brand gone the list would hide what matters to an allergy. Anyone can
 * add to it here (D64), and a household adds its own from the Foods page. Lower case; matched
 * whole words at the start of the name only.
 */
export const BRANDS: readonly string[] = [
  "bob's red mill",
  "boar's head",
  "breakstone's",
  "bush's",
  "campbell's",
  "hellmann's",
  "hunt's",
  "rao's",
  "siggi's",
  "smucker's",
  "trader joe's",
  'barilla',
  'belgioioso',
  'bertolli',
  'best foods',
  'better than bouillon',
  'cabot',
  'california olive ranch',
  'challenge',
  'chobani',
  'colavita',
  'de cecco',
  'del monte',
  'diamond crystal',
  'domino',
  'fage',
  'fairlife',
  'galbani',
  'ghirardelli',
  'gold medal',
  'good & gather',
  'goya',
  'great value',
  'heinz',
  'horizon',
  'hormel',
  'kerrygold',
  'kikkoman',
  'king arthur',
  'kirkland',
  'knorr',
  'land o lakes',
  "land o'lakes",
  'lurpak',
  'market pantry',
  'mccormick',
  'morton',
  'muir glen',
  'organic valley',
  'oscar mayer',
  'perdue',
  'philadelphia',
  'polly-o',
  'progresso',
  'sargento',
  'smithfield',
  'stonyfield',
  'swanson',
  'thai kitchen',
  'tillamook',
  'tyson',
];

/** The longest brand, in words; longer runs at the start of a name cannot be one. */
export const MAX_BRAND_WORDS = 3;

/**
 * A brand as it is compared: lower case, curly apostrophes made straight, single spaces. No
 * pattern, so any length of input stays linear.
 */
export function brandKey(name: string): string {
  return name
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .split(' ')
    .filter((w) => w !== '')
    .join(' ');
}

/**
 * Take a brand off the front of a food name: `splitBrand('Kerrygold unsalted butter')` is
 * `{ brand: 'Kerrygold', rest: 'unsalted butter' }`. `extra` holds a household's own brands, in
 * any case. A name that is only a brand stays whole, since it is all the cook wrote.
 */
/**
 * Words too general to stand for a food once a brand is gone: "Acme syrup" says more than
 * "syrup", so such a name keeps its brand.
 */
const GENERIC_AFTER_BRAND: ReadonlySet<string> = new Set([
  'syrup',
  'spread',
  'single',
  'singles',
  'creamer',
  'mix',
  'drink',
  'base',
  'blend',
  'product',
  'original',
]);

export function splitBrand(
  foodName: string,
  extra: Iterable<string> = [],
): { brand: string | null; rest: string } {
  const words = foodName
    .trim()
    .split(' ')
    .filter((w) => w !== '');
  const known = new Set(BRANDS);
  for (const b of extra) known.add(brandKey(b));
  for (let n = Math.min(MAX_BRAND_WORDS, words.length - 1); n >= 1; n--) {
    const head = words.slice(0, n).join(' ');
    if (known.has(brandKey(head))) {
      const rest = words.slice(n);
      if (rest.length === 1 && GENERIC_AFTER_BRAND.has(rest[0]!.toLowerCase())) break;
      return { brand: head, rest: rest.join(' ') };
    }
  }
  return { brand: null, rest: foodName };
}
