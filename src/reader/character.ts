// "Who is this?" for the people (and places) of a book. A word that the book uses as a name (capitalised in the middle of
// sentences, hardly ever written small) is looked up in the book itself instead of the dictionary: how often it has come up so
// far, where it first appears, its latest mentions, and, if the reader wants, a short summary from Froggy (the same free AI as
// Ask, from those passages only). Everything stops at the place the reader has reached: nothing ahead is ever shown or sent.

export interface CharInfo {
  name: string;
  /** mentions up to where the reader is */
  count: number;
  /** mentions in the whole book (only the number is shown) */
  total: number;
  first?: string;
  recent: string[];
  /** the passages a summary would be made from */
  passages: string[];
}

const COMMON = new Set(
  'I The A An And But Or So Then When Where What Who Why How This That These Those It He She They We You His Her Their Our My Your Its Mr Mrs Ms Dr Sir Lady Lord God Chapter Part Book One Two Three Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December English French Spanish German'.split(
    ' ',
  ),
);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Is this word used in the book as a name? */
export function isName(text: string, word: string): boolean {
  const w = word.trim().replace(/[’']s$/, '');
  if (!/^\p{Lu}[\p{L}’'-]{1,30}$/u.test(w) || COMMON.has(w)) return false;
  const all = (text.match(new RegExp(`(?<![\\p{L}])${esc(w)}(?![\\p{L}])`, 'gu')) ?? []).length;
  if (all < 3) return false;
  // capitalised after a small word or a comma: not the start of a sentence, so a name
  const mid = (text.match(new RegExp(`(?<=[\\p{Ll},;:]\\s)${esc(w)}(?![\\p{L}])`, 'gu')) ?? []).length;
  const small = (text.match(new RegExp(`(?<![\\p{L}])${esc(w.toLowerCase())}(?![\\p{L}])`, 'gu')) ?? []).length;
  return mid >= 2 && small < all * 0.25;
}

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

/** What the book has said about a name, up to `upTo` (a place in the text). */
export function charInfo(text: string, word: string, upTo: number): CharInfo {
  const name = word.trim().replace(/[’']s$/, '');
  const re = new RegExp(`(?<![\\p{L}])${esc(name)}(?![\\p{L}])`, 'gu');
  const at: number[] = [];
  for (const m of text.matchAll(re)) at.push(m.index ?? 0);
  const sofar = at.filter((i) => i <= upTo);
  // the passages a summary is made from: the first mentions, then evenly spread, then the latest (all before the reader's place)
  const pick = new Set<number>();
  sofar.slice(0, 3).forEach((i) => pick.add(i));
  const step = Math.max(1, Math.floor(sofar.length / 10));
  for (let k = 3; k < sofar.length; k += step) pick.add(sofar[k]);
  sofar.slice(-5).forEach((i) => pick.add(i));
  const passages = [...new Set([...pick].sort((a, b) => a - b).map((i) => sentenceAt(text, i)))].slice(0, 24);
  return {
    name,
    count: sofar.length,
    total: at.length,
    first: sofar.length ? sentenceAt(text, sofar[0]) : undefined,
    recent: [...new Set(sofar.slice(-3).reverse().map((i) => sentenceAt(text, i)))].filter((s) => s !== (sofar.length ? sentenceAt(text, sofar[0]) : '')).slice(0, 2),
    passages,
  };
}

/** Froggy's few lines on them, from the passages so far only (free AI; counts towards the day's questions) */
export async function charSummary(info: CharInfo, title: string, docId: string, lang?: string): Promise<string> {
  const { ask } = await import('../lib/ai');
  const r = await ask({
    title,
    docId,
    passages: info.passages,
    lang,
    history: [],
    question: `Who is ${info.name} in “${title}”, as far as the reader has got? In two or three short sentences: who they are (or what it is, if a place), who they are to the others, and what has happened with them so far. Use only the excerpts; say nothing about what comes later.`,
  });
  return r.text;
}
