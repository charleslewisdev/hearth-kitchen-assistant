/**
 * Brand names Hearth takes off the front of a food's name (D77, decided 2026-12-06): "Kerrygold
 * unsalted butter" is unsalted butter, with Kerrygold in the note, so one food holds every brand.
 * A brand is a preference, not a different food (D69).
 *
 * This is a starting list of brands that are usually followed by the food they make. Anyone can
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
  'almond breeze',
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
  'karo',
  'kerrygold',
  'kikkoman',
  'king arthur',
  'kirkland',
  'knorr',
  'kraft',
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
const MAX_BRAND_WORDS = 3;

/**
 * Take a brand off the front of a food name: `splitBrand('Kerrygold unsalted butter')` is
 * `{ brand: 'Kerrygold', rest: 'unsalted butter' }`. `extra` holds a household's own brands, in
 * any case. A name that is only a brand stays whole, since it is all the cook wrote.
 */
export function splitBrand(
  foodName: string,
  extra: Iterable<string> = [],
): { brand: string | null; rest: string } {
  const words = foodName
    .trim()
    .split(' ')
    .filter((w) => w !== '');
  const known = new Set(BRANDS);
  for (const b of extra) known.add(b.trim().toLowerCase());
  for (let n = Math.min(MAX_BRAND_WORDS, words.length - 1); n >= 1; n--) {
    const head = words.slice(0, n).join(' ');
    if (known.has(head.toLowerCase())) {
      return { brand: head, rest: words.slice(n).join(' ') };
    }
  }
  return { brand: null, rest: foodName };
}
