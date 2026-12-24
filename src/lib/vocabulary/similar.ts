/**
 * Similar tags, in Hebrew and English, instantly and for free.
 *
 * Pure (no database, no model): it runs in the browser over the vocabulary the
 * screen already holds, on every keystroke after a short debounce, so there is
 * never a paid call per letter. A term matches by any of its names — the
 * preferred spelling, its variants and its translations (keyword_translations,
 * 0047) — exactly, by prefix, inside, or within a typo or two; and by meaning,
 * through small curated bilingual concept groups for this archive (a wedding
 * brings up the ketubah; כלה brings up Wedding; Bombay brings up Mumbai).
 *
 * Extensible: add a group to CONCEPTS, or pass your own.
 */

export interface SuggestTerm {
  id: string;
  term: string;
  variants: string[];
  /** One label per language from keyword_translations, when known ({ he: 'חתונה', en: 'Wedding' }). */
  labels?: Partial<Record<string, string>>;
}

export type MatchKind = 'exact' | 'prefix' | 'contains' | 'fuzzy' | 'related';

export interface Suggestion {
  id: string;
  /** The preferred spelling: what a record stores. */
  term: string;
  he: string | null;
  en: string | null;
  match: MatchKind;
}

/**
 * Curated groups of words that belong together in Indian Jewish heritage, in
 * both languages. A query that names any member brings up vocabulary terms
 * named by any other member. Kept short and concrete on purpose.
 */
export const CONCEPTS: string[][] = [
  ['wedding', 'weddings', 'marriage', 'bride', 'groom', 'ketubah', 'ketuba', 'chuppah', 'huppah', 'henna', 'mehndi', 'engagement', 'betrothal',
    'חתונה', 'חתונות', 'נישואין', 'כלה', 'חתן', 'כתובה', 'חופה', 'חינה', 'אירוסין'],
  ['synagogue', 'synagogues', 'shul', 'prayer hall', 'knesset eliyahu', 'magen hassidim', 'magen david', 'paradesi', 'beth el',
    'בית כנסת', 'בתי כנסת', 'כנסת אליהו', 'מגן חסידים', 'מגן דוד', 'פרדסי'],
  ['prayer', 'prayers', 'prayer book', 'siddur', 'machzor', 'mahzor', 'liturgy', 'tallit', 'tefillin', 'תפילה', 'תפילות', 'סידור', 'מחזור', 'טלית', 'תפילין'],
  ['torah', 'sefer torah', 'torah scroll', 'scroll', 'megillah', 'parchment', 'haftarah', 'תורה', 'ספר תורה', 'מגילה', 'קלף', 'הפטרה'],
  ['family', 'families', 'genealogy', 'family tree', 'ancestors', 'parents', 'grandmother', 'grandfather', 'children',
    'משפחה', 'משפחות', 'שושלת', 'עץ משפחה', 'אבות', 'הורים', 'סבתא', 'סבא', 'ילדים'],
  ['circumcision', 'brit milah', 'bar mitzvah', 'bat mitzvah', 'funeral', 'burial', 'cemetery', 'memorial',
    'ברית מילה', 'בר מצווה', 'בת מצווה', 'הלוויה', 'קבורה', 'בית קברות', 'אזכרה'],
  ['music', 'song', 'songs', 'singing', 'hymn', 'piyyut', 'ovi', 'choir', 'instrument', 'instruments',
    'מוזיקה', 'מוסיקה', 'שיר', 'שירים', 'שירה', 'פיוט', 'פיוטים', 'זמר', 'מקהלה', 'כלי נגינה'],
  ['food', 'cooking', 'recipe', 'recipes', 'cuisine', 'kitchen', 'sweets', 'אוכל', 'מאכלים', 'מטבח', 'מתכון', 'מתכונים', 'בישול', 'ממתקים'],
  ['malida', 'eliyahu hanabi', 'elijah the prophet', 'מלידה', 'אליהו הנביא'],
  ['festival', 'festivals', 'holiday', 'holidays', 'purim', 'passover', 'pesach', 'seder', 'hanukkah', 'chanukah', 'rosh hashanah', 'yom kippur',
    'sukkot', 'simchat torah', 'shavuot', 'חג', 'חגים', 'פורים', 'פסח', 'סדר', 'חנוכה', 'ראש השנה', 'יום כיפור', 'סוכות', 'שמחת תורה', 'שבועות'],
  ['shabbat', 'sabbath', 'kiddush', 'havdalah', 'candles', 'שבת', 'קידוש', 'הבדלה', 'נרות'],
  ['mumbai', 'bombay', 'thane', 'maharashtra', 'מומבאי', 'בומביי', 'תאנה', 'מהרשטרה'],
  ['konkan', 'alibag', 'raigad', 'revdanda', 'navgaon', 'קונקן', 'אליבאג', 'רייגד'],
  ['cochin', 'kochi', 'kerala', 'malabar', 'mattancherry', 'ernakulam', 'parur', 'קוצין', 'קוצ׳ין', 'קרלה', 'מלבר', 'מטנצ׳רי'],
  ['kolkata', 'calcutta', 'bengal', 'baghdadi', 'כלכותה', 'קולקטה', 'בנגל', 'בגדדי', 'בגדדים'],
  ['manipur', 'mizoram', 'imphal', 'aizawl', 'bnei menashe', 'bene menashe', 'מניפור', 'מיזורם', 'אימפאל', 'בני מנשה'],
  ['pune', 'poona', 'ahmedabad', 'gujarat', 'delhi', 'פונה', 'אחמדאבאד', 'גוג׳ראט', 'דלהי'],
  ['bene israel', 'bnei israel', 'בני ישראל'],
  ['aliyah', 'immigration', 'emigration', 'israel', 'olim', 'עלייה', 'הגירה', 'ישראל', 'עולים'],
  ['school', 'schools', 'education', 'student', 'students', 'teacher', 'ort', 'בית ספר', 'חינוך', 'תלמיד', 'תלמידים', 'מורה'],
  ['photograph', 'photographs', 'photo', 'portrait', 'picture', 'צילום', 'צילומים', 'תמונה', 'תמונות', 'דיוקן'],
  ['letter', 'letters', 'correspondence', 'document', 'documents', 'certificate', 'passport', 'מכתב', 'מכתבים', 'תכתובת', 'מסמך', 'מסמכים', 'תעודה', 'דרכון'],
  ['clothing', 'dress', 'sari', 'textile', 'textiles', 'embroidery', 'jewellery', 'jewelry', 'לבוש', 'בגדים', 'שמלה', 'סארי', 'טקסטיל', 'רקמה', 'תכשיטים'],
];

const HEBREW = /[\u0590-\u05FF]/;
const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

/**
 * One spelling for matching: lower case, no Latin accents or Hebrew vowel
 * points, no geresh or apostrophe (קוצ׳ין = קוצ'ין = קוצין), final letters as
 * their ordinary forms, punctuation as spaces, spaces collapsed.
 */
export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u0591-\u05C7]/g, '')
    .toLowerCase()
    .replace(/[׳'’`"״]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Levenshtein distance, stopping early once it passes `max`. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, current[j]);
    }
    if (best > max) return max + 1;
    previous = current;
  }
  return previous[b.length];
}

const allowedTypos = (query: string) => (query.length >= 7 ? 2 : query.length >= 4 ? 1 : 0);

function closeEnough(query: string, name: string): boolean {
  const typos = allowedTypos(query);
  if (!typos) return false;
  if (distance(query, name, typos) <= typos) return true;
  return name.split(' ').some((word) => word.length >= 3 && distance(query, word, typos) <= typos);
}

/** Its Hebrew and English names: the translations when known, else the first name in each script. */
export function bilingual(term: SuggestTerm): { he: string | null; en: string | null } {
  const names = [term.term, ...term.variants];
  const he = term.labels?.he ?? names.find((n) => HEBREW.test(n)) ?? null;
  const en = term.labels?.en ?? names.find((n) => /[a-z]/i.test(n) && !HEBREW.test(n)) ?? null;
  return { he, en };
}

const RANK: Record<MatchKind, number> = { exact: 5, prefix: 4, contains: 3, fuzzy: 2, related: 1 };

/**
 * Existing terms like `query`, best first: exact, then prefix, inside, a typo
 * away, then related in meaning. `exclude` holds tags already chosen (any
 * spelling).
 */
export function suggestTags(terms: SuggestTerm[], query: string, options: { exclude?: string[]; limit?: number; concepts?: string[][] } = {}): Suggestion[] {
  const q = fold(query);
  if (!q) return [];
  const excluded = new Set((options.exclude ?? []).map(fold));
  const concepts = (options.concepts ?? CONCEPTS).map((group) => group.map(fold));
  // Members of every concept group the query names (by prefix from 2 letters, or a typo away).
  const related = new Set<string>();
  for (const group of concepts) {
    if (group.some((member) => member === q || (q.length >= 2 && member.startsWith(q)) || closeEnough(q, member))) {
      for (const member of group) related.add(member);
    }
  }

  const scored: (Suggestion & { rank: number })[] = [];
  for (const term of terms) {
    const names = [term.term, ...term.variants, ...Object.values(term.labels ?? {})].filter((n): n is string => Boolean(n)).map(fold);
    if (names.some((n) => excluded.has(n))) continue;
    let match: MatchKind | null = null;
    for (const name of names) {
      const kind: MatchKind | null = name === q ? 'exact'
        : name.startsWith(q) || name.split(' ').some((w) => w.startsWith(q)) ? 'prefix'
          : q.length >= 2 && name.includes(q) ? 'contains'
            : closeEnough(q, name) ? 'fuzzy'
              : related.has(name) || name.split(' ').some((w) => related.has(w)) ? 'related'
                : null;
      if (kind && (!match || RANK[kind] > RANK[match])) match = kind;
      if (match === 'exact') break;
    }
    if (!match) continue;
    scored.push({ id: term.id, term: term.term, ...bilingual(term), match, rank: RANK[match] });
  }
  scored.sort((a, b) => b.rank - a.rank || a.term.length - b.term.length || a.term.localeCompare(b.term));
  return scored.slice(0, options.limit ?? 8).map(({ rank: _rank, ...suggestion }) => { void _rank; return suggestion; });
}

/** The term `text` names (any spelling, variant or translation), as its preferred spelling; null when none. */
export function existingTerm(terms: SuggestTerm[], text: string): string | null {
  const q = fold(text);
  if (!q) return null;
  return terms.find((term) => [term.term, ...term.variants, ...Object.values(term.labels ?? {})].some((n) => n && fold(n) === q))?.term ?? null;
}

/** Is `text` already a term (any spelling, either language)? Then "add as new" is not offered. */
export function isExistingTag(terms: SuggestTerm[], text: string): boolean {
  return existingTerm(terms, text) !== null;
}
