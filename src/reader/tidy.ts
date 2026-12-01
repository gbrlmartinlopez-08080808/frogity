// Small repairs to a Liquid view once it is on screen, for things only visible with the pages side by side.
//
// 1. A paragraph that runs on from one page to the next was two paragraphs: the end of one page and the top of the next ("…has
//    something tear-her-down to" | 25 | "say. But none of this matters…"), with a paragraph's space and a page number between.
//    They become one paragraph again; the page's marker stays inside it, where the page turns, so going to a page still works.
// 2. Some PDFs give their ligatures (the joined "fi", "fl", "ff", "ffi", "ffl" of good typesetting) the wrong letters: "affirming"
//    comes out as "aɽrming", "office" as "oɽce". The odd letter is replaced by the ligature that makes a real word of it, learned
//    from the words of the book themselves.

const PARA = 'p:not(.toc):not(.code):not(.cap):not(.li)';

/** the block before `el` in the column, looking across the pieces a long book is cut into, skipping page markers */
function prevBlock(el: Element, markers: Element[]): Element | null {
  let cur: Element | null = el;
  for (;;) {
    let p: Element | null = cur.previousElementSibling;
    if (!p && cur.parentElement?.classList.contains('chunk')) {
      let c: Element | null = cur.parentElement.previousElementSibling;
      while (c && c.classList.contains('chunk') && !c.lastElementChild) c = c.previousElementSibling;
      p = c?.classList.contains('chunk') ? c.lastElementChild : c;
    }
    if (!p) return null;
    if (p.matches('.pg')) {
      markers.push(p);
      cur = p;
      continue;
    }
    return p;
  }
}

/** the last text in an element (to see how its sentence ends) */
function lastText(el: Element): Text | null {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = w.nextNode(); n; n = w.nextNode()) if ((n.textContent ?? '').trim()) last = n as Text;
  return last;
}

/** Puts paragraphs that run on across a page back together. */
export function joinContinuations(root: HTMLElement) {
  for (const c of Array.from(root.querySelectorAll<HTMLElement>('p.cont'))) {
    const markers: Element[] = [];
    const prev = prevBlock(c, markers);
    if (!prev || prev.tagName !== 'P' || !prev.matches(PARA) || prev.classList.contains('q') !== c.classList.contains('q')) continue;
    const tail = lastText(prev);
    const end = (tail?.textContent ?? '').replace(/\s+$/, '');
    // a sentence that had ended (a full stop, a closing quote) is not continued: that is a new paragraph that happens to start low
    if (!tail || /[.!?:]["”’»)]*$/.test(end)) continue;
    const head = (c.textContent ?? '').trimStart();
    // a word broken at the foot of the page ("exam-" | "ple") is mended; a hyphen between words ("tear-her-" | "down") is kept
    if (/\p{Ll}-$/u.test(end) && /^\p{Ll}/u.test(head) && !/-\p{L}+-$/u.test(end)) tail.textContent = end.slice(0, -1);
    else tail.textContent = end + ' ';
    for (const m of markers.reverse()) prev.appendChild(m);
    // the first text of the continued part loses its leading space (the space is already there)
    const first = document.createTreeWalker(c, NodeFilter.SHOW_TEXT).nextNode();
    if (first) first.textContent = (first.textContent ?? '').replace(/^\s+/, '');
    while (c.firstChild) prev.appendChild(c.firstChild);
    prev.classList.add('joined');
    c.remove();
  }
}

// ------------------------------------------------------------------------------------------------------------- ligatures
const LIGS = ['fi', 'fl', 'ff', 'ffi', 'ffl'];
/** letters that are never a ligature by accident: the IPA block (U+0250–02AF) and the private-use area, between letters */
const ODD = /[ɐ-ʯ-]/;
const ODD_IN_WORD = /(?<=\p{L})[ɐ-ʯ-](?=\p{L})|^[ɐ-ʯ-](?=\p{Ll})/gu;
const ODD_IN = new RegExp(ODD_IN_WORD.source, 'u');
/** fixed, by the old Adobe convention */
const KNOWN: Record<string, string> = { [String.fromCharCode(0xf001)]: 'fi', [String.fromCharCode(0xf002)]: 'fl' };
/** common words with a ligature in them (their plain forms: endings are taken off before looking) */
const WORDS = new Set(
  `affair affect affirm afford affluent afloat afflict aflame after baffle benefit bluff buff buffer chef cliff coffee coffin confirm conflict confine conference confident confidence configure confuse confusion cuff daffodil defiant define definite deficit deflect differ different difference difficult diffuse effect effective efficient efficiency effort elf fiction fidelity field fiend fierce fiery fifteen fifth fifty fig fight figure file fill film filter filth final finance financial find fine finger finish finite fire firm first fiscal fish fist fit five fix fixture fizz flag flagrant flair flake flame flank flap flare flash flask flat flatter flavor flavour flaw flea flee fleet flesh flex flexible flick flier flight flimsy fling flint flip flirt float flock flood floor flop flora floral flour flourish flow flower flu fluent fluid flung flush flute flutter fly flying gaffe giraffe glorify graffiti gruff huff identify identified indifferent ineffective influence influential inflict infinite inflate inflation insufficient justify magnificent manifest modify muffin muffle muffled notify off offence offend offense offensive offer office officer official offing offset offspring often outfit paraffin profile profit profitable proficient puff qualify quiff raffle refine reflect reflex refill rifle riff ruffle sacrifice satisfied satisfy scaffold scarf scientific scoff scuff scuffle selfish shuffle signify significant significance sniff snuff soft specific specify staff stiff stiffen stifle stuff stuffy suffer suffice sufficient suffix suffrage superfluous sniffle terrific tiff toffee traffic unfit waffle whiff baffled efface afflux affirmative affirmation chiffon conflate conflux deflate effluent effigy effuse fief fifties fiftieth fifteenth filmed final finale finalist flamboyant flamingo fledgling fleece flicker flinch flowed fluff fluffy fluke flurry flux inflow influx outflow overflow reflux reflexive soufflé suffuse affinity affix afflicted difficulty difficulties officially offering offered officers offices effects efforts figures fields films fingers fires fish flowers floors flows flights profits benefits reflects fluency inflection`.split(/\s+/),
);
const stems = (w: string) => {
  const out = [w];
  for (const [suf, rep] of [['ies', 'y'], ['ied', 'y'], ['ing', ''], ['ing', 'e'], ['ed', ''], ['ed', 'e'], ['es', ''], ['s', ''], ['ly', ''], ['ally', ''], ['er', ''], ['ers', ''], ['ment', ''], ['ness', ''], ['ation', ''], ['ations', ''], ['ity', 'e'], ['al', ''], ['ive', ''], ['ively', '']] as const)
    if (w.endsWith(suf) && w.length - suf.length >= 2) out.push(w.slice(0, -suf.length) + rep);
  return out;
};
const known = (w: string) => stems(w.toLowerCase()).some((s) => WORDS.has(s));

/**
 * Mends ligatures written as the wrong letters. Each odd letter takes the ligature that makes a known word of the words it is in;
 * one that is never decided by a word of its own takes the one the rest of the book chose for it (when the book is sure).
 */
export function fixLigatures(root: HTMLElement) {
  if (!ODD.test(root.textContent ?? '')) return;
  const nodes: Text[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (ODD.test(n.textContent ?? '')) nodes.push(n as Text);
  // what each odd letter is, by votes from the words it appears in
  const votes = new Map<string, Map<string, number>>();
  const wordRe = /[\p{L}ɐ-ʯ-]+/gu;
  for (const n of nodes)
    for (const m of (n.textContent ?? '').matchAll(wordRe)) {
      const word = m[0];
      const ch = word.match(ODD)?.[0];
      if (!ch || !/\p{L}/u.test(word.replace(ODD, ''))) continue;
      for (const lig of LIGS)
        if (known(word.split(ch).join(lig))) {
          const v = votes.get(ch) ?? new Map<string, number>();
          v.set(lig, (v.get(lig) ?? 0) + 1);
          votes.set(ch, v);
        }
    }
  const decided = new Map<string, string>(Object.entries(KNOWN));
  for (const [ch, v] of votes) {
    const ranked = [...v].sort((a, b) => b[1] - a[1]);
    // the book is sure: two words or more, and clearly more than for any other reading
    if (ranked[0][1] >= 2 && ranked[0][1] >= 2 * (ranked[1]?.[1] ?? 0)) decided.set(ch, ranked[0][0]);
  }
  for (const n of nodes) {
    const t = n.textContent ?? '';
    const fixed = t.replace(wordRe, (word) => {
      const ch = word.match(ODD)?.[0];
      if (!ch || !ODD_IN.test(word)) return word;
      // this word decides for itself when it can; otherwise what the book decided
      const own = LIGS.filter((l) => known(word.split(ch).join(l)));
      // at the start of a word only a real word will do (a lone sign before letters may be meant)
      if (word.indexOf(ch) === 0 && !own.length) return word;
      const lig = own.length === 1 ? own[0] : own.length > 1 && decided.has(ch) && own.includes(decided.get(ch)!) ? decided.get(ch)! : decided.get(ch);
      return lig ? word.replace(ODD_IN_WORD, lig) : word;
    });
    if (fixed !== t) n.textContent = fixed;
  }
}
