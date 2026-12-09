// DOM utilities for the liquid reading column.
import { sentences } from '../lib/tts';

const BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,figcaption,dd,dt,td,th,pre';
const BOX = 'div,section,article,header,footer,main,aside,figure';

/** Wrap every sentence in <span class="s" data-i> (possibly several spans per sentence). Returns sentence count. */
export function wrapSentences(root: HTMLElement, lang = 'en'): number {
  if (root.dataset.wrapped) return Number(root.dataset.wrapped);
  let n = 0;
  const real = Array.from(root.querySelectorAll<HTMLElement>(BLOCKS)).filter((b) => !b.querySelector(BLOCKS) || b.tagName === 'LI');
  // text that sits in no paragraph at all (an e-book can keep lines, like the cast of a scene, in plain boxes): its nearest box is
  // read as a paragraph of its own, in its place among the others, so nothing on the page is left unread
  const stray = new Set<HTMLElement>();
  const all = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = all.nextNode() as Text | null; t; t = all.nextNode() as Text | null) {
    const pe = t.parentElement;
    if (!t.data.trim() || !pe || pe.closest(BLOCKS) || pe.closest('.katex, math, script, style, .eqno, .lq-sources, .gen-toc, nav, .s')) continue;
    const box = pe.closest<HTMLElement>(BOX);
    stray.add(box && root.contains(box) && box !== root ? box : root);
  }
  const blocks = stray.size ? [...real, ...stray].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)) : real;
  for (const b of stray) if (b !== root) b.classList.add('sb');
  for (const b of blocks) {
    if (b.closest('.katex, math, pre') && b.tagName !== 'PRE') continue;
    if (b.closest('.lq-sources, .gen-toc')) continue; // the folded sources at the back, and the made-up contents, are not read aloud
    const box = stray.has(b);
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => {
        const pe = t.parentElement;
        if (!pe || pe.closest('.katex, math, .s, .eqno')) return NodeFilter.FILTER_REJECT;
        // a box reads only its own loose text: its paragraphs, and the boxes inside it, are read by themselves
        if (box && (pe.closest(BLOCKS) || (pe.closest(BOX) ?? root) !== (b === root ? root : b) || pe.closest('script, style, nav, .lq-sources, .gen-toc'))) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes: Text[] = [];
    let full = '';
    const starts: number[] = [];
    for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
      starts.push(full.length);
      nodes.push(t);
      full += t.data;
    }
    if (!full.trim()) continue;
    const segs = sentences(full, lang);
    if (!segs.length) continue;
    // boundaries: absolute offsets where a new sentence begins
    const bounds = segs.map((s) => s.start);
    const sentenceAt = (off: number) => {
      let lo = 0;
      let hi = bounds.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (bounds[mid] <= off) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const base = n;
    for (let k = 0; k < nodes.length; k++) {
      const node = nodes[k];
      const s0 = starts[k];
      const len = node.data.length;
      // split node at boundaries inside it
      const cuts: number[] = [0];
      for (const bd of bounds) if (bd > s0 && bd < s0 + len) cuts.push(bd - s0);
      cuts.push(len);
      const frag = document.createDocumentFragment();
      for (let c = 0; c < cuts.length - 1; c++) {
        const piece = node.data.slice(cuts[c], cuts[c + 1]);
        if (!piece) continue;
        if (!piece.trim()) {
          frag.appendChild(document.createTextNode(piece));
          continue;
        }
        const span = document.createElement('span');
        span.className = 's';
        span.dataset.i = String(base + sentenceAt(s0 + cuts[c]));
        span.textContent = piece;
        frag.appendChild(span);
      }
      node.replaceWith(frag);
    }
    n += segs.length;
  }
  root.dataset.wrapped = String(n);
  return n;
}

/**
 * The elements of every sentence, found once (a book can hold a hundred thousand of them; looking one up with a selector
 * walks them all, and Listen looks sentences up all the time). The index is rebuilt when the page it was made from is replaced.
 */
const spanIndex = new WeakMap<HTMLElement, { n: number; map: Map<number, HTMLElement[]> }>();
export function spansOf(root: HTMLElement, i: number): HTMLElement[] {
  const n = Number(root.dataset.wrapped ?? 0);
  let ix = spanIndex.get(root);
  const stale = !ix || ix.n !== n || !!(ix.map.get(i)?.[0] && !ix.map.get(i)![0].isConnected);
  if (stale) {
    const map = new Map<number, HTMLElement[]>();
    root.querySelectorAll<HTMLElement>('.s').forEach((el) => {
      const k = Number(el.dataset.i);
      const l = map.get(k);
      if (l) l.push(el);
      else map.set(k, [el]);
    });
    ix = { n, map };
    spanIndex.set(root, ix);
  }
  return ix!.map.get(i) ?? [];
}

export function sentenceText(root: HTMLElement, i: number): string {
  return spansOf(root, i)
    .map((s) => s.textContent ?? '')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The sentence's text exactly as it is in the page (whitespace not collapsed), so offsets into it match what was tapped. */
export function sentenceRaw(root: HTMLElement, i: number): string {
  return spansOf(root, i)
    .map((s) => s.textContent ?? '')
    .join('');
}

/** Which sentence, and which character inside it, a screen point lands on (the start of the tapped word). */
export function sentenceAtPoint(root: HTMLElement, x: number, y: number): { i: number; offset: number } | null {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  let node: Node | null = null;
  let off = 0;
  if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y);
    node = r?.startContainer ?? null;
    off = r?.startOffset ?? 0;
  } else if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    node = p?.offsetNode ?? null;
    off = p?.offset ?? 0;
  }
  const el = (node?.nodeType === 3 ? node.parentElement : (node as HTMLElement | null))?.closest<HTMLElement>('.s');
  if (!el || !node || !root.contains(el)) return null;
  const i = Number(el.dataset.i);
  let before = 0;
  for (const s of spansOf(root, i)) {
    if (s === el) break;
    before += (s.textContent ?? '').length;
  }
  // position inside this span's text
  let inside = 0;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    if (t === node) {
      inside += off;
      break;
    }
    inside += (t as Text).data.length;
  }
  let offset = before + inside;
  const raw = sentenceRaw(root, i);
  while (offset > 0 && /\S/.test(raw[offset - 1] ?? ' ')) offset--; // back to the start of the word
  return { i, offset };
}

let sayingEls: HTMLElement[] = [];
export function markSaying(root: HTMLElement, i: number | null) {
  // only the sentence that was lit is put out (no search through the whole book); stopping cleans everything
  sayingEls.forEach((s) => s.classList.remove('say'));
  sayingEls = [];
  if (i === null) {
    root.querySelectorAll('.s.say').forEach((s) => s.classList.remove('say'));
    return null;
  }
  const els = spansOf(root, i);
  els.forEach((s) => s.classList.add('say'));
  sayingEls = [...els];
  return els[0] ?? null;
}

/** First sentence index visible in the scroll container. */
export function firstVisibleSentence(root: HTMLElement, scroller: HTMLElement): number {
  const top = scroller.getBoundingClientRect().top + 80;
  const spans = root.querySelectorAll<HTMLElement>('.s');
  let lo = 0;
  let hi = spans.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].getBoundingClientRect().bottom < top) lo = mid + 1;
    else hi = mid;
  }
  return spans[lo] ? Number(spans[lo].dataset.i) : 0;
}

// ------------------------------------------------------------------ text search & highlight anchoring

function textIndex(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => (t.parentElement?.closest('.katex-mathml, .eqno') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: { node: Text; start: number }[] = [];
  let text = '';
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    nodes.push({ node: t, start: text.length });
    text += t.data;
  }
  return { nodes, text };
}

function rangeFor(idx: ReturnType<typeof textIndex>, start: number, end: number): Range | null {
  const find = (off: number, isEnd: boolean) => {
    let lo = 0;
    let hi = idx.nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (idx.nodes[mid].start <= off - (isEnd ? 1 : 0)) lo = mid;
      else hi = mid - 1;
    }
    const n = idx.nodes[lo];
    return n ? { node: n.node, off: Math.min(n.node.data.length, off - n.start) } : null;
  };
  const a = find(start, false);
  const b = find(end, true);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a.node, a.off);
  r.setEnd(b.node, b.off);
  return r;
}

/** Wrap a range's text nodes with <mark> elements (works across element boundaries). */
function wrapRange(range: Range, cls: string, data?: Record<string, string>): HTMLElement[] {
  const marks: HTMLElement[] = [];
  const root = range.commonAncestorContainer.nodeType === Node.TEXT_NODE ? range.commonAncestorContainer.parentNode! : range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) if (range.intersectsNode(t)) texts.push(t);
  if (root.nodeType === Node.TEXT_NODE) texts.push(root as Text);
  for (const t of texts) {
    let node = t;
    let s = 0;
    let e = t.data.length;
    if (t === range.startContainer) s = range.startOffset;
    if (t === range.endContainer) e = range.endOffset;
    if (s >= e) continue;
    if (!t.data.trim() && !t.parentElement?.closest(BLOCKS)) continue; // the space between two paragraphs: nothing to mark
    if (e < node.data.length) node.splitText(e);
    if (s > 0) node = node.splitText(s);
    const m = document.createElement('mark');
    m.className = cls;
    if (data) Object.entries(data).forEach(([k, v]) => (m.dataset[k] = v));
    node.replaceWith(m);
    m.appendChild(node);
    marks.push(m);
  }
  return marks;
}

export function clearMarks(root: HTMLElement, cls: string) {
  root.querySelectorAll(`mark.${cls}`).forEach((m) => {
    const p = m.parentNode!;
    while (m.firstChild) p.insertBefore(m.firstChild, m);
    p.removeChild(m);
    p.normalize?.();
  });
}

export function findAll(root: HTMLElement, query: string, limit = 500): HTMLElement[][] {
  clearMarks(root, 'find');
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const idx = textIndex(root);
  const hay = idx.text.toLowerCase();
  const hits: [number, number][] = [];
  let at = hay.indexOf(q);
  while (at >= 0 && hits.length < limit) {
    hits.push([at, at + q.length]);
    at = hay.indexOf(q, at + q.length);
  }
  // wrap from the end so earlier offsets stay valid
  const groups: HTMLElement[][] = [];
  for (let i = hits.length - 1; i >= 0; i--) {
    const r = rangeFor(idx, hits[i][0], hits[i][1]);
    if (r) groups.unshift(wrapRange(r, 'find'));
  }
  return groups;
}

/** Selection → serialisable anchor (text + prefix). */
export function anchorFromSelection(root: HTMLElement, sel: Selection) {
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const text = sel.toString();
  if (!text.trim()) return null;
  const pre = document.createRange();
  pre.setStart(root, 0);
  pre.setEnd(r.startContainer, r.startOffset);
  const before = pre.toString();
  return { text, prefix: before.slice(-40) };
}

/** Where each highlight sits in the column's text (start and end offsets). The words are matched with their prefix first, then on
 * their own; spaces and line breaks are not counted, so a passage that runs over two paragraphs is found too. */
export function locateHighlights(root: HTMLElement, list: { id: string; text: string; prefix: string }[], idx = textIndex(root)) {
  // the text without its spaces, and where each of its letters sits in the full text
  const map: number[] = [];
  let compact = '';
  for (let i = 0; i < idx.text.length; i++)
    if (!/\s/.test(idx.text[i])) {
      compact += idx.text[i];
      map.push(i);
    }
  const squash = (t: string) => t.replace(/\s+/g, '');
  const found: { id: string; s: number; e: number }[] = [];
  for (const h of list) {
    let at = idx.text.indexOf(h.prefix + h.text);
    let s = at >= 0 ? at + h.prefix.length : -1;
    let e = s >= 0 ? s + h.text.length : -1;
    if (s < 0) {
      at = idx.text.indexOf(h.text);
      if (at >= 0) (s = at), (e = at + h.text.length);
    }
    if (s < 0) {
      const t = squash(h.text);
      if (!t) continue;
      const p = squash(h.prefix);
      let c = p ? compact.indexOf(p + t) : -1;
      c = c >= 0 ? c + p.length : compact.indexOf(t);
      if (c >= 0) (s = map[c]), (e = map[c + t.length - 1] + 1);
    }
    if (s >= 0 && e > s) found.push({ id: h.id, s, e });
  }
  return found;
}

export function applyHighlights(root: HTMLElement, list: { id: string; text: string; prefix: string }[]) {
  clearMarks(root, 'hl');
  if (!list.length) return;
  const idx = textIndex(root);
  const found = locateHighlights(root, list, idx);
  found.sort((a, b) => b.s - a.s);
  for (const f of found) {
    const r = rangeFor(idx, f.s, f.e);
    if (r) wrapRange(r, 'hl', { id: f.id });
  }
}

/** The selected words as offsets in the column's text (the same count `locateHighlights` uses). */
export function selectionSpan(root: HTMLElement, sel: Selection): { s: number; e: number } | null {
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const idx = textIndex(root);
  const at = (node: Node, off: number, end: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const n = idx.nodes.find((x) => x.node === node);
      if (n) return n.start + off;
    }
    // an element boundary: the first text after it (or, for an end, the last text before it)
    const probe = document.createRange();
    let best = end ? 0 : idx.text.length;
    for (const n of idx.nodes) {
      probe.selectNodeContents(n.node);
      const cmp = r.comparePoint(n.node, 0);
      if (!end && cmp >= 0 && n.start < best && probe.comparePoint(node, 0) !== 0) best = Math.min(best, n.start);
      if (end && cmp <= 0) best = Math.max(best, n.start + n.node.data.length);
    }
    return best;
  };
  const s = at(r.startContainer, r.startOffset, false);
  const e = at(r.endContainer, r.endOffset, true);
  return e > s ? { s, e } : null;
}

/** The passage between two offsets: its words (as they read, with the breaks between paragraphs) and the text just before it. */
export function spanText(root: HTMLElement, s: number, e: number): { text: string; prefix: string } | null {
  const idx = textIndex(root);
  const r = rangeFor(idx, s, e);
  if (!r) return null;
  return { text: r.toString(), prefix: idx.text.slice(Math.max(0, s - 40), s) };
}

export function wordAt(x: number, y: number): { word: string; rect: DOMRect; range: Range } | null {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const r = doc.caretRangeFromPoint?.(x, y);
  if (!r || r.startContainer.nodeType !== Node.TEXT_NODE) return null;
  const t = r.startContainer as Text;
  const s = t.data;
  let a = r.startOffset;
  let b = r.startOffset;
  const isW = (c: string) => /[\p{L}\p{N}'’-]/u.test(c);
  while (a > 0 && isW(s[a - 1])) a--;
  while (b < s.length && isW(s[b])) b++;
  const word = s.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
  if (!word) return null;
  const range = document.createRange();
  range.setStart(t, a);
  range.setEnd(t, b);
  return { word, rect: range.getBoundingClientRect(), range };
}

const REF_HEAD =
  /^(?:(?:chapter\s+)?\d+[.:)\s]+)?(references?(?: list)?|bibliograph(?:y|ie|ía)|selected bibliography|works cited|sources|notes|endnotes|footnotes|literature(?: cited)?|further reading|citations|referencias|notas|bibliografia|références|bibliographie|literatur|quellen|anmerkungen|riferimenti|note|referências)\s*:?$/i;
/** the bibliography-like shape of one sentence: "Smith, J. A., & Lee, K. (2019). Title. Journal, 12(3), 45–67." */
const REF_LINE = [
  /^\[?\d{1,3}\]?[.)]?\s*[\p{Lu}][\p{L}'’.\- ]+,\s*(?:[\p{Lu}]\.\s*){1,4}.*(?:19|20)\d{2}/u,
  /^[\p{Lu}][\p{L}'’\-]+,\s*(?:[\p{Lu}]\.\s*-?){1,4}(?:,|\s&|\sand|\s\()/u,
  /\b(?:doi:|arxiv:|doi\.org|pp\.\s*\d|vol\.\s*\d|\d+\(\d+\),\s*\d+)/i,
  /^(?:ibid|idem|op\.? cit|loc\. cit)\b/i,
  /^\d{1,3}\s+(?:See|Cf\.?|Compare|Ibid|On this|For more|Quoted|Translation|Author)\b/,
];
/**
 * The stretches of the text nobody wants read aloud: the reference list and notes at the back (and a "Notes" section at the end of a
 * chapter), anything inside a footnote or endnote container, and single lines that are plainly bibliography entries.
 */
export function referenceRanges(root: HTMLElement, total: number): [number, number][] {
  const first = (el: Element) => {
    const s = el.matches('.s') ? el : el.querySelector<HTMLElement>('.s');
    return s ? Number((s as HTMLElement).dataset.i) : -1;
  };
  const heads = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6,p.heading,.chapter-title'))
    .map((h) => ({ i: first(h), ref: REF_HEAD.test((h.textContent ?? '').replace(/\s+/g, ' ').trim()) }))
    .filter((h) => h.i >= 0)
    .sort((a, b) => a.i - b.i);
  const out: [number, number][] = [];
  heads.forEach((h, k) => {
    if (!h.ref) return;
    const late = h.i > total * 0.62;
    out.push([h.i, late ? total : heads[k + 1]?.i ?? total]);
  });
  for (const el of Array.from(root.querySelectorAll('.footnote, .footnotes, .endnotes, .endnote, .references, .bibliography, [role="doc-endnotes"], [role="doc-footnote"], [role="doc-bibliography"], [epub\\:type~="footnote"], [epub\\:type~="endnotes"], [epub\\:type~="bibliography"], aside.note'))) {
    const a = Array.from(el.querySelectorAll<HTMLElement>('.s')).map((s) => Number(s.dataset.i));
    if (a.length) out.push([Math.min(...a), Math.max(...a) + 1]);
  }
  return out;
}
export const isReferenceLine = (t: string) => t.length < 400 && REF_LINE.some((re) => re.test(t));

// ------------------------------------------------------------------ growing a selection (word → sentence → paragraphs)
const leafBlocks = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(BLOCKS)).filter((b) => !b.querySelector(BLOCKS) || b.tagName === 'LI');
const blockIn = (root: HTMLElement, n: Node | null) => {
  const el = (n instanceof HTMLElement ? n : n?.parentElement)?.closest<HTMLElement>(BLOCKS);
  return el && root.contains(el) ? el : null;
};
/** characters from the start of `el` to a point in it */
const offsetIn = (el: HTMLElement, node: Node, off: number) => {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, off);
  return r.toString().length;
};
/** the text node and offset `pos` characters into `el` */
const pointIn = (el: HTMLElement, pos: number): [Node, number] => {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
    if (pos <= t.data.length) return [t, pos];
    pos -= t.data.length;
    last = t;
  }
  return last ? [last, last.data.length] : [el, el.childNodes.length];
};

/**
 * Makes the selection a whole sentence or whole paragraphs, so a passage is picked in one tap instead of by dragging handles
 * across the page. Tapped again, it takes in the next sentence (or paragraph). Returns false when it cannot (not in the text).
 */
/**
 * Grow the selection: 'sentence' takes in the whole sentence(s) (or the next one), 'paragraph' the whole paragraph(s) (or the
 * next one), and 'step' goes one step up each time: a few words become their sentence, a whole sentence its paragraph, and a
 * whole paragraph takes in the next.
 */
export function growSelection(root: HTMLElement, to: 'sentence' | 'paragraph' | 'step', lang = 'en'): boolean {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return false;
  const r = sel.getRangeAt(0);
  const a = blockIn(root, r.startContainer);
  const b = blockIn(root, r.endContainer) ?? a;
  if (!a || !b) return false;
  const blocks = leafBlocks(root);
  const s0 = offsetIn(a, r.startContainer, r.startOffset);
  const e0 = offsetIn(b, r.endContainer, r.endOffset);
  const bText = b.textContent ?? '';
  let startEl = a;
  let endEl = b;
  let s = s0;
  let e = e0;
  if (to === 'step') {
    // already whole sentences (from the start of one to the end of another)? then the paragraph
    const sa = sentences(a.textContent ?? '', lang);
    const sb = b === a ? sa : sentences(bText, lang);
    const first = sa.find((x) => s0 >= x.start && s0 < x.start + x.text.length);
    const last = sb.find((x) => e0 > x.start && e0 <= x.start + x.text.length);
    const fs = first ? first.start + (first.text.length - first.text.trimStart().length) : -1;
    const le = last ? last.start + last.text.trimEnd().length : -1;
    const whole = !first || !last || (s0 <= fs && e0 >= le);
    to = whole ? 'paragraph' : 'sentence';
  }
  if (to === 'paragraph') {
    s = 0;
    e = bText.length;
    // already whole paragraphs: take in the next one
    if (s0 === 0 && e0 >= bText.trimEnd().length) {
      const next = blocks[blocks.indexOf(b) + 1];
      if (next) {
        endEl = next;
        e = (next.textContent ?? '').length;
      }
    }
  } else {
    const aText = a.textContent ?? '';
    const sa = sentences(aText, lang);
    const sb = b === a ? sa : sentences(bText, lang);
    const first = sa.find((x) => s0 >= x.start && s0 < x.start + x.text.length) ?? sa[0];
    const lastIdx = Math.max(0, sb.findIndex((x) => e0 > x.start && e0 <= x.start + x.text.length));
    let last = sb[lastIdx] ?? sb[sb.length - 1];
    if (!first || !last) return false;
    s = first.start + (first.text.length - first.text.trimStart().length);
    let end = last.start + last.text.trimEnd().length;
    // already whole sentences: the next sentence too (in the next paragraph when this one is done)
    if (s0 <= s && e0 >= end) {
      if (sb[lastIdx + 1]) {
        last = sb[lastIdx + 1];
        end = last.start + last.text.trimEnd().length;
      } else {
        const next = blocks[blocks.indexOf(b) + 1];
        const nx = next ? sentences(next.textContent ?? '', lang)[0] : undefined;
        if (next && nx) {
          endEl = next;
          end = nx.start + nx.text.trimEnd().length;
        }
      }
    }
    e = end;
  }
  const out = document.createRange();
  const [sn, so] = pointIn(startEl, s);
  const [en, eo] = pointIn(endEl, e);
  out.setStart(sn, so);
  out.setEnd(en, eo);
  sel.removeAllRanges();
  sel.addRange(out);
  return true;
}

/**
 * Colours characters' names in the text (each name in its own colour), for the book's name-colour setting. `names` holds the
 * forms that count as each character ("Mr. Darcy", "Darcy") and the colour to show them in; the longest form wins where two
 * overlap.
 */
export function applyNameColours(root: HTMLElement, names: { forms: string[]; colour: string }[]) {
  clearMarks(root, 'nm');
  if (!names.length) return;
  const idx = textIndex(root);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hits: { s: number; e: number; colour: string }[] = [];
  for (const n of names) {
    const alt = [...n.forms].sort((a, b) => b.length - a.length).map((f) => f.split(' ').map((w) => esc(w.replace(/\.$/, '')) + (w.endsWith('.') ? '\\.?' : '')).join('\\s+'));
    if (!alt.length) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    for (const m of idx.text.matchAll(re)) hits.push({ s: m.index ?? 0, e: (m.index ?? 0) + m[0].length, colour: n.colour });
  }
  // the longest first where two overlap ("Mr. Darcy" over "Darcy"), then from the end so earlier places stay put
  hits.sort((a, b) => a.s - b.s || b.e - a.e);
  const keep: typeof hits = [];
  for (const h of hits) if (!keep.length || h.s >= keep[keep.length - 1].e) keep.push(h);
  for (const h of keep.reverse()) {
    const r = rangeFor(idx, h.s, h.e);
    if (!r) continue;
    for (const m of wrapRange(r, 'nm')) m.style.setProperty('--nm', h.colour);
  }
}
