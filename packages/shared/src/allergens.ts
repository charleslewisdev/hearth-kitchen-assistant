/**
 * Allergens and the words that name them on a recipe or a label (D66). A safety feature: Hearth
 * warns and never decides, so a miss is worse than a false alarm, and an unknown allergen is an
 * error, never "nothing found".
 *
 * Matching is by whole words, case-insensitive, with plural, hyphen and space variants. Phrases
 * are entries of their own ("corn syrup", "soy sauce"), and a word inside a longer name that is
 * a different food is listed under `not` ("cream of tartar" is not dairy, "peanut butter" is not
 * butter). Nothing here is a pattern over the text; see `findAllergens`.
 */

export type AllergenLevel = 'avoid' | 'check';

export interface AllergenEntry {
  /** What the cook reads: "Peanut", "Shellfish". */
  label: string;
  /** Words and phrases that name it, lower case, words separated by single spaces. */
  words: readonly string[];
  /** Longer names that contain one of `words` but are something else. */
  not?: readonly string[];
}

/** The allergens Hearth knows, by key. Households add words of their own to any of them. */
export const ALLERGENS = {
  peanut: {
    label: 'Peanut',
    words: ['peanut', 'groundnut', 'arachis oil', 'peanut butter', 'peanut oil', 'goober'],
  },
  'tree-nut': {
    label: 'Tree nut',
    words: [
      'almond',
      'cashew',
      'walnut',
      'pecan',
      'pistachio',
      'hazelnut',
      'filbert',
      'macadamia',
      'brazil nut',
      'pine nut',
      'pignoli',
      'chestnut',
      'praline',
      'marzipan',
      'nutella',
      'gianduja',
      'almond milk',
      'almond flour',
      'cashew milk',
      'amaretto',
      'frangelico',
    ],
    not: ['water chestnut'],
  },
  milk: {
    label: 'Milk',
    words: [
      'milk',
      'butter',
      'buttermilk',
      'cream',
      'heavy cream',
      'sour cream',
      'whipping cream',
      'half and half',
      'cheese',
      'yogurt',
      'yoghurt',
      'kefir',
      'ghee',
      'whey',
      'casein',
      'caseinate',
      'lactose',
      'curd',
      'ricotta',
      'mozzarella',
      'parmesan',
      'cheddar',
      'feta',
      'mascarpone',
      'paneer',
      'creme fraiche',
      'custard',
      'ice cream',
      'gelato',
    ],
    not: [
      'peanut butter',
      'almond butter',
      'cashew butter',
      'apple butter',
      'cocoa butter',
      'shea butter',
      'nut butter',
      'sunflower butter',
      'cream of tartar',
      'coconut cream',
      'cream of coconut',
      'coconut milk',
      'almond milk',
      'oat milk',
      'soy milk',
      'rice milk',
      'cashew milk',
      'coconut yogurt',
      'lemon curd',
      'bean curd',
    ],
  },
  egg: {
    label: 'Egg',
    words: [
      'egg',
      'egg white',
      'egg yolk',
      'yolk',
      'albumen',
      'mayonnaise',
      'mayo',
      'meringue',
      'aioli',
    ],
  },
  wheat: {
    label: 'Wheat',
    words: [
      'wheat',
      'flour',
      'all purpose flour',
      'bread flour',
      'bread',
      'breadcrumb',
      'bread crumb',
      'panko',
      'pasta',
      'noodle',
      'spaghetti',
      'semolina',
      'durum',
      'farro',
      'spelt',
      'couscous',
      'bulgur',
      'seitan',
      'tortilla',
      'pita',
      'cracker',
      'soy sauce',
      'shoyu',
    ],
    not: [
      'almond flour',
      'rice flour',
      'coconut flour',
      'corn flour',
      'chickpea flour',
      'oat flour',
      'tapioca flour',
      'potato flour',
      'cassava flour',
      'rice noodle',
      'corn tortilla',
      'buckwheat',
      'tamari',
    ],
  },
  soy: {
    label: 'Soy',
    words: [
      'soy',
      'soya',
      'soybean',
      'edamame',
      'tofu',
      'tempeh',
      'miso',
      'soy sauce',
      'tamari',
      'shoyu',
      'soy milk',
      'soy lecithin',
      'natto',
    ],
  },
  fish: {
    label: 'Fish',
    words: [
      'fish',
      'salmon',
      'tuna',
      'cod',
      'anchovy',
      'sardine',
      'tilapia',
      'halibut',
      'trout',
      'mackerel',
      'haddock',
      'snapper',
      'bass',
      'catfish',
      'fish sauce',
      'worcestershire',
      'bonito',
      'dashi',
    ],
    not: ['shellfish'],
  },
  shellfish: {
    label: 'Shellfish',
    words: [
      'shellfish',
      'shrimp',
      'prawn',
      'crab',
      'lobster',
      'crayfish',
      'crawfish',
      'langoustine',
      'scallop',
      'clam',
      'mussel',
      'oyster',
      'oyster sauce',
      'squid',
      'calamari',
      'octopus',
      'shrimp paste',
    ],
    not: ['oyster mushroom', 'crab apple'],
  },
  sesame: {
    label: 'Sesame',
    words: ['sesame', 'sesame oil', 'sesame seed', 'tahini', 'benne', 'gomasio', 'halva', 'halvah'],
  },
  corn: {
    label: 'Corn',
    words: [
      'corn',
      'maize',
      'cornstarch',
      'corn starch',
      'cornflour',
      'corn flour',
      'corn syrup',
      'high fructose corn syrup',
      'cornmeal',
      'corn meal',
      'polenta',
      'grits',
      'hominy',
      'masa',
      'masa harina',
      'popcorn',
      'corn tortilla',
      'corn oil',
      'cornflake',
      'baby corn',
      'creamed corn',
    ],
    not: ['peppercorn', 'corned beef'],
  },
} as const satisfies Record<string, AllergenEntry>;

export type AllergenKey = keyof typeof ALLERGENS;

export function isAllergenKey(key: string): key is AllergenKey {
  return Object.prototype.hasOwnProperty.call(ALLERGENS, key);
}

/** One allergen to look for: Hearth's words for it, if it has any, and the household's own. */
export interface AllergenToFind {
  /** What the warning names. */
  label: string;
  level: AllergenLevel;
  /** A key into `ALLERGENS`, or null for one the household defined from its own words. */
  key: string | null;
  /** The household's own words for it. */
  words: readonly string[];
}

/** A match: which allergen, at which level, and the words in the text that named it. */
export interface AllergenHit {
  label: string;
  level: AllergenLevel;
  words: string[];
}

/** The longest phrase anywhere in the dictionary, in words; longer runs cannot match. */
const MAX_PHRASE_WORDS = 6;

/**
 * A word as it is compared: lower case, with an English plural taken off, so "Peanuts",
 * "anchovies" and "dishes" meet "peanut", "anchovy" and "dish". Both forms are kept, since some
 * words end in s on their own ("hummus", "couscous").
 */
function forms(word: string): string[] {
  const out = [word];
  if (word.length > 3 && word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`);
  if (word.length > 3 && word.endsWith('es')) out.push(word.slice(0, -2));
  if (word.length > 2 && word.endsWith('s') && !word.endsWith('ss')) out.push(word.slice(0, -1));
  return out;
}

/**
 * The text's words, lower case, split on anything that is not a letter or a digit: hyphens,
 * spaces and punctuation all separate, so "half-and-half" is three words. One pass over the
 * characters, so it stays linear on any input.
 */
export function allergenWords(text: string): string[] {
  const words: string[] = [];
  let current = '';
  for (const ch of text.toLowerCase().normalize('NFD')) {
    // Accents fall away ("crème" is "creme"); letters and digits build a word.
    if (ch >= '̀' && ch <= 'ͯ') continue;
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) current += ch;
    else if (current !== '') {
      words.push(current);
      current = '';
    }
  }
  if (current !== '') words.push(current);
  return words;
}

/** A phrase in the dictionary's own form, so "Half-and-half" and "half and half" are one key. */
function phraseKey(phrase: string): string {
  return allergenWords(phrase).join(' ');
}

/**
 * The allergens named in `text`, each with the words that named it. Throws for an allergen whose
 * key Hearth does not know, rather than reporting it absent.
 *
 * Linear in the text: every start position tries phrases of at most `MAX_PHRASE_WORDS` words, by
 * set lookup.
 */
export function findAllergens(text: string, allergens: readonly AllergenToFind[]): AllergenHit[] {
  const words = allergenWords(text);
  const hits: AllergenHit[] = [];
  for (const allergen of allergens) {
    let entry: AllergenEntry | null = null;
    if (allergen.key !== null) {
      if (!isAllergenKey(allergen.key)) {
        throw new Error('Unknown allergen');
      }
      entry = ALLERGENS[allergen.key];
    }
    const want = new Set([...(entry?.words ?? []), ...allergen.words].map(phraseKey));
    want.delete('');
    const notWanted = new Set((entry?.not ?? []).map(phraseKey));
    if (want.size === 0) continue;

    // Positions covered by a name that is something else, so "peanut butter" keeps "butter" from
    // counting as milk while "peanut" still counts as peanut.
    const excluded = new Array<boolean>(words.length).fill(false);
    const found = new Set<string>();
    for (let start = 0; start < words.length; start++) {
      for (let n = Math.min(MAX_PHRASE_WORDS, words.length - start); n >= 1; n--) {
        const run = words.slice(start, start + n);
        if (matchesAny(run, notWanted)) {
          for (let i = start; i < start + n; i++) excluded[i] = true;
          break;
        }
      }
    }
    for (let start = 0; start < words.length; start++) {
      for (let n = Math.min(MAX_PHRASE_WORDS, words.length - start); n >= 1; n--) {
        let covered = true;
        for (let i = start; i < start + n; i++) covered &&= excluded[i]!;
        if (covered) continue;
        const run = words.slice(start, start + n);
        const phrase = matchesAny(run, want);
        if (phrase !== null) {
          found.add(phrase);
          break;
        }
      }
    }
    if (found.size > 0) {
      hits.push({ label: allergen.label, level: allergen.level, words: [...found] });
    }
  }
  return hits;
}

/**
 * The phrase in `set` these words spell, trying each word's plural-free form on the last word
 * and on every word of a one-word run, or null. A phrase's inner words match as written.
 */
function matchesAny(run: string[], set: ReadonlySet<string>): string | null {
  if (set.size === 0) return null;
  const head = run.slice(0, -1).join(' ');
  for (const last of forms(run[run.length - 1]!)) {
    const phrase = head === '' ? last : `${head} ${last}`;
    if (set.has(phrase)) return phrase;
  }
  return null;
}
