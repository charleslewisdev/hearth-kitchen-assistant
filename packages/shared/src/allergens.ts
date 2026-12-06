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
    words: [
      'peanut',
      'groundnut',
      'arachis oil',
      'peanut butter',
      'peanut oil',
      'goober',
      'peanutbutter',
      'pb and j',
    ],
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
      'mixed nut',
      'nut',
      'pesto',
      'nougat',
      'frangipane',
      'hazelnut spread',
      'tree nut',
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
      'pecorino',
      'gruyere',
      'brie',
      'gouda',
      'ricotta salata',
      'creamer',
      'queso',
      'burrata',
      'provolone',
      'swiss cheese',
      'margarine',
      'milk chocolate',
      'chocolate chip',
      'quesadilla',
      'half n half',
      'dairy',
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
      'penne',
      'tamari',
      'macaroni',
      'orzo',
      'ramen',
      'udon',
      'lasagna',
      'fettuccine',
      'linguine',
      'rigatoni',
      'fusilli',
      'gnocchi',
      'biscuit',
      'pie crust',
      'puff pastry',
      'dough',
      'pizza dough',
      'cookie',
      'crouton',
      'dumpling',
      'wonton',
      'pretzel',
      'bagel',
      'croissant',
      'pancake mix',
      'roux',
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
      'buckwheat',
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
      'teriyaki',
      'hoisin',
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
      'codfish',
      'swordfish',
      'pollock',
      'flounder',
      'sole',
      'mahi mahi',
      'branzino',
      'seafood',
      'monkfish',
      'whitefish',
      'herring',
      'caviar',
      'roe',
      'eel',
      'sea bass',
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
      'crabmeat',
      'scampi',
      'langostino',
      'abalone',
      'krill',
      'seafood',
      'crabcake',
      'crab cake',
      'cuttlefish',
      'cockle',
      'crawdad',
      'xo sauce',
      'clamato',
      'octopi',
      'mollusk',
      'escargot',
      'snail',
      'surimi',
      'imitation crab',
      'crustacean',
      'shellfish stock',
      'seafood stock',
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
      'ketchup',
      'barbecue sauce',
      'bbq sauce',
      'pancake syrup',
      'glucose',
      'caramel color',
      'caramel colour',
      'modified food starch',
      'tamale',
      'hominy',
      'masa',
      'masa harina',
      'popcorn',
      'corn tortilla',
      'corn oil',
      'cornflake',
      'baby corn',
      'creamed corn',
      'powdered sugar',
      'confectioners sugar',
      "confectioner's sugar",
      'icing sugar',
      'baking powder',
      'dextrose',
      'maltodextrin',
      'tostada',
      'corn chip',
      'tortilla chip',
      'karo',
      'hfcs',
      'cornsyrup',
      'glucose syrup',
      'sweetcorn',
      'cornbread',
      'corn bread',
      'corn muffin',
      'grits',
    ],
    not: ['peppercorn', 'corned beef'],
  },
} as const satisfies Record<string, AllergenEntry>;

export type AllergenKey = keyof typeof ALLERGENS;

/** Other names a cook may type for an allergen Hearth knows. */
const ALIASES: Record<string, AllergenKey> = {
  dairy: 'milk',
  lactose: 'milk',
  nut: 'tree-nut',
  'tree nut': 'tree-nut',
  groundnut: 'peanut',
  soya: 'soy',
  soybean: 'soy',
  'sesame seed': 'sesame',
  seafood: 'shellfish',
  crustacean: 'shellfish',
  maize: 'corn',
};

/**
 * The allergen Hearth knows by this name, typed any way ("Tree nuts", "Eggs", "Dairy"), or null.
 */
export function allergenKeyForName(name: string): AllergenKey | null {
  for (const form of phraseKeys(name)) {
    for (const key of Object.keys(ALLERGENS) as AllergenKey[]) {
      if (form === key.replace('-', ' ') || form === phraseKey(ALLERGENS[key].label)) return key;
    }
    const alias = ALIASES[form];
    if (alias) return alias;
  }
  return null;
}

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
  /**
   * A level for some words, which outranks the allergen's own: corn syrup to avoid, cornstarch
   * to check, baking powder (a trace) to ignore. Keys are words as the household wrote them, its
   * own or Hearth's.
   */
  wordLevels?: Readonly<Record<string, AllergenWordLevel>>;
}

/** A word's own level: an allergen level, or `ignore` for a trace the household doesn't mind. */
export type AllergenWordLevel = AllergenLevel | 'ignore';

/**
 * A match: which allergen, at which level, and the words in the text that named it. `unchecked`
 * marks an allergen Hearth could not look for (a key it no longer knows): a warning, never a
 * silent "none found".
 */
export interface AllergenHit {
  label: string;
  level: AllergenLevel;
  words: string[];
  unchecked?: boolean;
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
const INVISIBLE: ReadonlySet<string> = new Set([
  '\u00ad',
  '\u200b',
  '\u200c',
  '\u200d',
  '\u2060',
  '\ufeff',
  '\u200e',
  '\u200f',
]);

/** Characters that join a word to the next rather than separate two items: spaces, hyphens, quotes. */
const JOINERS: ReadonlySet<string> = new Set([' ', '\t', '-', '\u2010', '\u2011', "'", '\u2019']);

export function allergenWords(text: string): string[] {
  return tokenize(text).words;
}

/**
 * The text's words, and after which of them the text broke at punctuation (a comma, a
 * semicolon, a bracket), so a name that is something else is never read across two items:
 * "oyster, mushrooms" is not oyster mushrooms. One pass over the characters.
 */
function tokenize(text: string): { words: string[]; breakAfter: boolean[] } {
  const words: string[] = [];
  const breakAfter: boolean[] = [];
  let current = '';
  const end = () => {
    if (current !== '') {
      words.push(current);
      breakAfter.push(false);
      current = '';
    }
  };
  // NFKD takes ligatures and full-width letters apart ("ﬂour" is "flour") as well as accents.
  for (const ch of text.normalize('NFKD').toLowerCase()) {
    // Soft hyphens and zero-width characters from a scraped page join, not split: "pea\u00adnut".
    if (INVISIBLE.has(ch)) continue;
    // Accents fall away ("crème" is "creme").
    if (ch >= '\u0300' && ch <= '\u036f') continue;
    const letter = ch >= 'a' && ch <= 'z';
    const digit = ch >= '0' && ch <= '9';
    if (letter || digit) {
      // "2eggs" from a scan is 2 eggs, and "milk²" on a label is milk and a footnote.
      if (current !== '') {
        const lastIsDigit = /[0-9]/.test(current[current.length - 1]!);
        if ((letter && lastIsDigit) || (digit && !lastIsDigit)) end();
      }
      current += ch;
      continue;
    }
    end();
    if (ch === '&') {
      // "half & half" is half and half.
      words.push('and');
      breakAfter.push(false);
    } else if (!JOINERS.has(ch) && breakAfter.length > 0) {
      breakAfter[breakAfter.length - 1] = true;
    }
  }
  end();
  return { words, breakAfter };
}

/** A phrase in the dictionary's own form, so "Half-and-half" and "half and half" are one key. */
function phraseKey(phrase: string): string {
  return allergenWords(phrase).join(' ');
}

/**
 * A phrase and its plural-free forms, so a word given as "cashews" still meets "1 cashew" in a
 * recipe as well as "cashews".
 */
function phraseKeys(phrase: string): string[] {
  const words = allergenWords(phrase);
  if (words.length === 0) return [];
  const head = words.slice(0, -1).join(' ');
  return forms(words[words.length - 1]!).map((last) => (head === '' ? last : `${head} ${last}`));
}

/**
 * Why a word a household adds could never match, or null when it can: Hearth reads plain Latin
 * letters and digits (accents fall away), in phrases of up to six words.
 */
export function allergenWordProblem(word: string): string | null {
  const words = allergenWords(word);
  if (words.length === 0) return 'Use letters or numbers.';
  if (words.length > MAX_PHRASE_WORDS) return `Use at most ${MAX_PHRASE_WORDS} words.`;
  for (const ch of word.normalize('NFKD')) {
    if (/\p{L}/u.test(ch) && !/[a-z]/i.test(ch)) {
      return 'Hearth can only match plain letters a to z here, so spell it that way.';
    }
  }
  return null;
}

/**
 * The allergens named in `text`, each with the words that named it. Throws for an allergen whose
 * key Hearth does not know, rather than reporting it absent.
 *
 * Linear in the text: every start position tries phrases of at most `MAX_PHRASE_WORDS` words, by
 * set lookup.
 */
export function findAllergens(text: string, allergens: readonly AllergenToFind[]): AllergenHit[] {
  const { words, breakAfter } = tokenize(text);
  const hits: AllergenHit[] = [];
  for (const allergen of allergens) {
    let entry: AllergenEntry | null = null;
    if (allergen.key !== null) {
      if (!isAllergenKey(allergen.key)) {
        // Fail closed for this one allergen: say it could not be checked, never "none".
        hits.push({ label: allergen.label, level: allergen.level, words: [], unchecked: true });
        continue;
      }
      entry = ALLERGENS[allergen.key];
    }
    const { want, wantMax, notWanted, notMax, wordLevel } = compiled(allergen, entry);
    if (want.size === 0) continue;

    // Positions covered by a name that is something else, so "peanut butter" keeps "butter" from
    // counting as milk while "peanut" still counts as peanut.
    const excluded = new Array<boolean>(words.length).fill(false);
    const found = new Set<string>();
    for (let start = 0; notMax > 0 && start < words.length; start++) {
      for (let n = Math.min(notMax, words.length - start); n >= 1; n--) {
        // A name that is something else never spans punctuation.
        let broken = false;
        for (let i = start; i < start + n - 1; i++) broken ||= breakAfter[i]!;
        if (broken) continue;
        const run = words.slice(start, start + n);
        if (matchesAny(run, notWanted, false)) {
          for (let i = start; i < start + n; i++) excluded[i] = true;
          break;
        }
      }
    }
    for (let start = 0; start < words.length; start++) {
      for (let n = Math.min(wantMax, words.length - start); n >= 1; n--) {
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
    // Each word at its own level; a hit warns at the strictest of them, and ignored words drop out.
    const named: string[] = [];
    let level: AllergenLevel | null = null;
    for (const phrase of found) {
      const own = wordLevel.get(phrase) ?? allergen.level;
      if (own === 'ignore') continue;
      named.push(phrase);
      level = level === 'avoid' || own === 'avoid' ? 'avoid' : 'check';
    }
    if (level !== null) hits.push({ label: allergen.label, level, words: named });
  }
  return hits;
}

/** One allergen's words as sets, built once and kept, since every line of every recipe asks. */
interface Compiled {
  want: ReadonlySet<string>;
  /** The longest run worth trying: the longest phrase, or 3 for a split one-word name. */
  wantMax: number;
  notWanted: ReadonlySet<string>;
  notMax: number;
  /** Phrase (in matching form) to its own level. */
  wordLevel: ReadonlyMap<string, AllergenWordLevel>;
}

const COMPILED = new Map<string, Compiled>();
const COMPILED_LIMIT = 500;

/**
 * Spellings Hearth knows of one ingredient, so a level a household sets on one of them covers
 * them all: "corn syrup" at avoid also means "cornsyrup", "HFCS" and "Karo".
 */
export const SAME_INGREDIENT: readonly (readonly string[])[] = [
  [
    'corn syrup',
    'cornsyrup',
    'high fructose corn syrup',
    'hfcs',
    'karo',
    'karo syrup',
    'glucose syrup',
  ],
  ['cornstarch', 'corn starch', 'cornflour', 'corn flour'],
  ['powdered sugar', 'confectioners sugar', "confectioner's sugar", 'icing sugar'],
  ['cornmeal', 'corn meal'],
  ['cornbread', 'corn bread'],
  ['half and half', 'half n half'],
  ['shellfish', 'shell fish'],
];

const RANK: Record<AllergenWordLevel, number> = { ignore: 1, check: 2, avoid: 3 };

function compiled(allergen: AllergenToFind, entry: AllergenEntry | null): Compiled {
  const levels = Object.entries(allergen.wordLevels ?? {}).sort(([x], [y]) => (x < y ? -1 : 1));
  // JSON, so no word a household types can make two different setups share a cache entry.
  const cacheKey = JSON.stringify([allergen.key, allergen.words, levels]);
  const seen = COMPILED.get(cacheKey);
  if (seen) return seen;
  const want = new Set(
    [...(entry?.words ?? []), ...allergen.words, ...levels.map(([w]) => w)].flatMap(phraseKeys),
  );
  want.delete('');

  // A word's level covers its other spellings; where two settings meet on one spelling, the
  // stricter wins, so a duplicate can never quietly lower a warning.
  const wordLevel = new Map<string, AllergenWordLevel>();
  const setLevel = (k: string, l: AllergenWordLevel) => {
    const had = wordLevel.get(k);
    if (had === undefined || RANK[l] > RANK[had]) wordLevel.set(k, l);
  };
  for (const [w, l] of levels) {
    const keys = phraseKeys(w);
    const group = SAME_INGREDIENT.find((g) => g.some((name) => keys.includes(phraseKey(name))));
    for (const k of [...keys, ...(group ?? []).flatMap(phraseKeys)]) setLevel(k, l);
  }

  // A name the household asked for by itself is never excluded as "something else": a
  // household that adds "corned beef" means corned beef.
  const asked = new Set([...allergen.words, ...levels.map(([w]) => w)].flatMap(phraseKeys));
  const notWanted = new Set((entry?.not ?? []).map(phraseKey).filter((k) => !asked.has(k)));
  notWanted.delete('');
  const longest = (set: ReadonlySet<string>) =>
    Math.min(MAX_PHRASE_WORDS, Math.max(0, ...[...set].map((p) => p.split(' ').length)));
  const result: Compiled = {
    want,
    wantMax: Math.min(MAX_PHRASE_WORDS, Math.max(longest(want), want.size > 0 ? 3 : 0)),
    notWanted,
    notMax: longest(notWanted),
    wordLevel,
  };
  if (COMPILED.size >= COMPILED_LIMIT) COMPILED.clear();
  COMPILED.set(cacheKey, result);
  return result;
}

/**
 * The phrase in `set` these words spell, trying each word's plural-free form on the last word
 * and on every word of a one-word run, or null. A phrase's inner words match as written.
 */
function matchesAny(run: string[], set: ReadonlySet<string>, join = true): string | null {
  if (set.size === 0) return null;
  const head = run.slice(0, -1).join(' ');
  for (const last of forms(run[run.length - 1]!)) {
    const phrase = head === '' ? last : `${head} ${last}`;
    if (set.has(phrase)) return phrase;
  }
  // Split or hyphenated spellings of a one-word name: "shell-fish", "pea nuts", "corn-bread".
  // Never for names that are something else: "pepper corn" must not become peppercorn and hide corn.
  if (join && run.length > 1 && run.length <= 3) {
    for (const joined of forms(run.join(''))) if (set.has(joined)) return joined;
  }
  return null;
}
