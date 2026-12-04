// "Who is this?" for the people (and places) of a book. Words the book uses as a name are looked up in the book itself, not the
// dictionary: how often the name has come up so far, the other names it goes by, where it first appears, its latest mentions, and,
// if the reader wants, a short summary from Froggy (the same free AI as Ask, from those passages only). Everything stops at the
// place the reader has reached: nothing ahead is ever shown or sent.
//
// A name is recognised in any of the ways a reader would select it:
//   · one word the book writes as a name: capitalised in the middle of sentences, hardly ever written small ("Darcy", "Ahab")
//   · a full name or a name with its title ("Elizabeth Bennet", "Mr. Darcy", "Captain Ahab"): counted together with the shorter
//     forms the book uses for the same person ("Elizabeth"; "Darcy")
//   · a phrase that names someone over and over, even in small letters ("the little prince", "the fox", "the Scarecrow")
// and a selected possessive ("Darcy's") or a leading article ("the little prince") is the same name.

export interface CharInfo {
  name: string;
  /** the other names the book has used for them so far ("Mr. Darcy", "Fitzwilliam Darcy") */
  aka: string[];
  /** mentions up to where the reader is */
  count: number;
  /** mentions in the whole book (only the number is shown) */
  total: number;
  first?: string;
  recent: string[];
  /** the passages a summary would be made from */
  passages: string[];
}

/** A name, as found in the book: what to show, and the forms that count as a mention of it. */
export interface NameRef {
  name: string;
  /** the words matched in the text (each form is a mention); case is ignored only for a name the book writes small */
  forms: string[];
  icase: boolean;
  /** false: maybe a figure of the story, maybe a plain word ("the fox", "the house"): the book's tab is offered, not opened first */
  strong: boolean;
}

const COMMON = new Set(
  'I The A An And But Or So Then When Where What Who Why How This That These Those It He She They We You His Her Their Our My Your Its Yes No Oh Well Now Here There Not All Some One Two Three Chapter Part Book Volume Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December English French Spanish German God Heaven'.split(
    ' ',
  ),
);
/** titles before a name: "Mr. Darcy" is Darcy */
const TITLES = new Set(
  'mr mrs miss ms mx dr doctor sir dame lady lord captain capt colonel col general gen major lieutenant lt sergeant sgt uncle aunt auntie king queen prince princess duke duchess count countess baron baroness professor prof father mother brother sister saint st madame madam mme mademoiselle mlle monsieur m señor senor señora senora señorita don doña dona herr frau fräulein signor signora master mistress'.split(
    ' ',
  ),
);
const ARTICLES = new Set('the a an el la los las le les l der die das den il lo gli o os as'.split(' '));
const SMALL = new Set('of and the a an to in on at for with by from or as is was de del da di du von van y e et und'.split(' '));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isCap = (w: string) => /^\p{Lu}/u.test(w);
/** a form as a pattern: whole words only, any spacing between them, a title's full stop optional */
const formRe = (f: string) =>
  f
    .split(' ')
    .map((w) => esc(w.replace(/\.$/, '')) + (TITLES.has(w.replace(/\.$/, '').toLowerCase()) ? '\\.?' : ''))
    .join('\\s+');
function count(text: string, forms: string[], icase: boolean): number[] {
  if (!forms.length) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...forms].sort((a, b) => b.length - a.length).map(formRe).join('|')})(?![\\p{L}\\p{N}])`, icase ? 'giu' : 'gu');
  const at: number[] = [];
  for (const m of text.matchAll(re)) at.push(m.index ?? 0);
  return at;
}
const n = (text: string, word: string, flags = 'gu') => (text.match(new RegExp(`(?<![\\p{L}\\p{N}])${esc(word)}(?![\\p{L}\\p{N}])`, flags)) ?? []).length;

/** Is this one word written as a name in the book (not a word that merely starts a sentence)? */
function nameWord(text: string, w: string): boolean {
  if (!/^\p{Lu}[\p{L}’'-]{1,30}$/u.test(w) || COMMON.has(w) || TITLES.has(w.toLowerCase())) return false;
  const all = n(text, w);
  if (all < 2) return false;
  // capitalised after a small word, a comma or a title: not the start of a sentence, so a name
  const mid = (text.match(new RegExp(`(?<=[\\p{Ll},;:]\\s|\\b(?:${[...TITLES].map(esc).join('|')})\\.?\\s)${esc(w)}(?![\\p{L}])`, 'giu')) ?? []).length;
  const small = n(text, w.toLowerCase());
  return mid >= 1 && small < all * 0.34 && (all >= 3 || mid >= 2);
}

/** Cleans a selection the way a reader means it: no possessive, no quotes or full stops round it, single spaces. */
function clean(sel: string): string[] {
  const words = sel
    .replace(/[“”"‘«»()[\]¡¿!?;:,]/g, ' ')
    .replace(/[’']s\b/g, '')
    .replace(/[’']$/g, '')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, '').replace(/(?<!^\p{Lu})\.$/u, ''))
    .filter(Boolean);
  return words.length > 5 ? [] : words;
}

/**
 * The name a selection stands for in this book (its forms), or null when it is an ordinary word or phrase (then the dictionary
 * is the right answer). `text` is the book's text.
 */
export function findName(text: string, sel: string): NameRef | null {
  let words = clean(sel);
  if (!words.length) return null;
  // "the little prince" is "little prince"
  const article = words.length > 1 && ARTICLES.has(words[0].toLowerCase());
  if (article) words = words.slice(1);
  const bare = (w: string) => w.replace(/\.$/, '').toLowerCase();
  // "Mr. Darcy", "Captain Ahab": the person is the name after the title (the title is one of the ways the book says it)
  const titled = words.length > 1 && TITLES.has(bare(words[0])) && isCap(words[1]);
  const core = titled ? words.slice(1) : words;
  const caps = core.filter(isCap);
  const phrase = words.join(' ');

  if (core.length === 1) {
    const w = core[0];
    if (nameWord(text, w)) return { name: titled ? phrase : w, forms: [w], icase: false, strong: true };
    // a title with a name the book writes otherwise only rarely ("Mr. Bumble" twice) is still that person
    if (titled && n(text, phrase.replace(/\./g, ''), 'gu') + n(text, phrase, 'gu') >= 2) return { name: phrase, forms: [w], icase: false, strong: true };
    // "the fox", "the rose": a figure of the story, or just a word; the book's tab is there, the dictionary still comes first
    if (!isCap(w) && w.length >= 3 && !SMALL.has(w.toLowerCase())) {
      const the = n(text, `the ${w.toLowerCase()}`, 'giu');
      if (the >= (article ? 5 : 8)) return { name: `The ${w.toLowerCase()}`, forms: [w.toLowerCase()], icase: true, strong: false };
    }
    return null;
  }

  // a full name, every word written as a name: "Elizabeth Bennet" is also "Elizabeth" (a family name alone may be anyone in the
  // family, so only the whole name and the given name count); "Mr. Fitzwilliam Darcy" also "Darcy"
  const allCaps = core.every((w) => isCap(w) || SMALL.has(w.toLowerCase()));
  if (allCaps && caps.length >= 1) {
    const full = n(text, core.join(' '));
    const given = caps[0];
    const family = caps[caps.length - 1];
    const forms = [core.join(' ')];
    if (titled) forms.push(family);
    else if (caps.length > 1) {
      // whichever the book calls them by: the given name (Elizabeth) or the family name (Bloom, Mulligan)
      const alone = (w: string) => (nameWord(text, w) ? n(text, w) - full : 0);
      const g = alone(given);
      const f = alone(family);
      if (g > 0 && g >= f * 0.3) forms.push(given);
      else if (f > 0) forms.push(family);
    }
    if (full >= 2 || forms.length > 1) return { name: phrase, forms, icase: false, strong: true };
    return null;
  }

  // a phrase the book keeps naming someone (or something) by: "little prince", "white rabbit", "the Scarecrow"
  const meaningful = core.filter((w) => w.length >= 3 && !SMALL.has(w.toLowerCase()));
  if (!meaningful.length) return null;
  const times = n(text, core.join(' '), 'giu');
  if (times >= 5 || (times >= 3 && caps.length > 0)) {
    // the way the book writes it most often is the way it is shown
    const shown = new Map<string, number>();
    for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])${core.map(esc).join('\\s+')}(?![\\p{L}])`, 'giu'))) shown.set(m[0].replace(/\s+/g, ' '), (shown.get(m[0].replace(/\s+/g, ' ')) ?? 0) + 1);
    const best = [...shown].sort((a, b) => b[1] - a[1])[0]?.[0] ?? core.join(' ');
    return { name: best.charAt(0).toUpperCase() + best.slice(1), forms: [core.join(' ')], icase: true, strong: true };
  }
  return null;
}

/** Kept for the tests and callers that only need a yes or no. */
export const isName = (text: string, word: string) => !!findName(text, word);

/** the sentence around a place in the text */
function sentenceAt(text: string, i: number) {
  let a = Math.max(0, text.lastIndexOf('\n', i));
  for (const m of ['. ', '! ', '? ', '” ']) {
    const k = text.lastIndexOf(m, i);
    if (k + 2 > a && k >= 0) a = k + 2;
  }
  let b = text.length;
  for (const m of ['. ', '! ', '? ', '\n']) {
    const k = text.indexOf(m, i);
    if (k >= 0 && k + 1 < b) b = k + 1;
  }
  const s = text.slice(a, b).replace(/\s+/g, ' ').trim();
  return s.length > 260 ? s.slice(0, 257).replace(/\s+\S*$/, '') + '…' : s;
}

/** the longer names the book gives the same person, up to `upTo` ("Mr. Darcy", "Fitzwilliam Darcy" for "Darcy") */
function akaOf(text: string, ref: NameRef, upTo: number): string[] {
  if (ref.icase) return [];
  const before = text.slice(0, upTo);
  const out = new Map<string, number>();
  for (const f of ref.forms) {
    if (f.includes(' ')) continue;
    const titles = [...TITLES].map((t) => esc(t.charAt(0).toUpperCase() + t.slice(1))).join('|');
    const re = new RegExp(`(?<![\\p{L}])(?:(?:${titles})\\.?\\s+(?:\\p{Lu}[\\p{L}’'-]+\\s+)?${esc(f)}|\\p{Lu}[\\p{L}’'-]+\\s+${esc(f)}|${esc(f)}\\s+\\p{Lu}[\\p{L}’'-]+)(?![\\p{L}])`, 'gu');
    for (const m of before.matchAll(re)) {
      const s = m[0].replace(/\s+/g, ' ').replace(/[’']s$/, '');
      const ws = s.split(' ');
      // not a sentence that happens to start with a capital ("When Darcy…") or a name that follows another ("Darcy Elizabeth")
      if (ws.some((w) => COMMON.has(w))) continue;
      out.set(s, (out.get(s) ?? 0) + 1);
    }
  }
  return [...out]
    .filter(([s, k]) => k >= 2 && s !== ref.name && !ref.forms.includes(s))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([s]) => s);
}

/** What the book has said about a name, up to `upTo` (a place in the text). */
export function charInfo(text: string, ref: NameRef, upTo: number): CharInfo {
  const at = count(text, ref.forms, ref.icase);
  const sofar = at.filter((i) => i <= upTo);
  // the passages a summary is made from: the first mentions, then evenly spread, then the latest (all before the reader's place)
  const pick = new Set<number>();
  sofar.slice(0, 3).forEach((i) => pick.add(i));
  const step = Math.max(1, Math.floor(sofar.length / 10));
  for (let k = 3; k < sofar.length; k += step) pick.add(sofar[k]);
  sofar.slice(-5).forEach((i) => pick.add(i));
  const passages = [...new Set([...pick].sort((a, b) => a - b).map((i) => sentenceAt(text, i)))].slice(0, 24);
  const first = sofar.length ? sentenceAt(text, sofar[0]) : undefined;
  return {
    name: ref.name,
    aka: akaOf(text, ref, upTo),
    count: sofar.length,
    total: at.length,
    first,
    recent: [...new Set(sofar.slice(-3).reverse().map((i) => sentenceAt(text, i)))].filter((s) => s !== first).slice(0, 2),
    passages,
  };
}

/** Froggy's few lines on them, from the passages so far only (free AI; counts towards the day's questions) */
export async function charSummary(info: CharInfo, title: string, docId: string, lang?: string): Promise<string> {
  const { ask } = await import('../lib/ai');
  const names = [info.name, ...info.aka].map((s) => `“${s}”`).join(', ');
  const r = await ask({
    title,
    docId,
    passages: info.passages,
    lang,
    history: [],
    question: `Who is ${info.name} in “${title}”, as far as the reader has got? (The book calls them ${names}.) In two or three short sentences: who they are (or what it is, if a place or thing), who they are to the others, and what has happened with them so far. Use only the excerpts; say nothing about what comes later, and do not explain what the word means in general.`,
  });
  return r.text;
}
