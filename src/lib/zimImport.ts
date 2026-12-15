// Turning one entry of a ZIM archive into a document on the shelf.
import { entryForLink, isHtml, joinPath, readable, Zim, type ZimEntry } from './formats/zim';
import { generatedCover, getFile, importFile } from './library';
import { getState, patchDoc } from './store';
import { readUriRange } from './native';
import type { DocMeta } from './types';

// ------------------------------------------------------------------ archives on the shelf

const open = new Map<string, Promise<Zim>>();

/** The archive behind a shelf item, opened once and kept: on Android read in place from the picked file, in a browser from its saved copy. */
export function openArchive(doc: DocMeta): Promise<Zim> {
  let z = open.get(doc.id);
  if (!z) {
    z = (async () => {
      if (doc.uri) {
        const uri = doc.uri;
        return Zim.open({ size: doc.size > 0 ? doc.size : Number.MAX_SAFE_INTEGER, read: (pos, len) => readUriRange(uri, pos, len) });
      }
      const b = await getFile(doc.id);
      if (!b) throw new Error('The file for this document is missing.');
      return Zim.open(b);
    })();
    open.set(doc.id, z);
    z.catch(() => open.delete(doc.id));
  }
  return z;
}

/** A cover for an archive: a cloth-bound volume in the archive's own colour, with its icon, name, language and size. */
export async function zimCover(title: string, icon?: Blob, author?: string, extra?: { language?: string; count?: number }): Promise<Blob> {
  try {
    await Promise.all([document.fonts.load('500 30px "Noto Serif"'), document.fonts.load('400 12px "JetBrains Mono"')]).catch(() => {});
    const W = 360;
    const H = 520;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    const ic = icon ? await createImageBitmap(icon).catch(() => undefined) : undefined;
    // the archive's colour: the average of its icon's coloured pixels, deepened like book cloth
    let rgb = [38, 52, 44];
    if (ic) {
      const t = document.createElement('canvas');
      t.width = t.height = 24;
      const tc = t.getContext('2d')!;
      tc.drawImage(ic, 0, 0, 24, 24);
      const d = tc.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [R, G, B, A] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        const sat = Math.max(R, G, B) - Math.min(R, G, B);
        if (A < 128 || (sat < 24 && (R > 225 || R < 30))) continue;
        r += R; g += G; b += B; n++;
      }
      if (n) rgb = [r / n, g / n, b / n].map((v) => Math.round(v * 0.42 + 14));
    }
    const [r, g, b] = rgb;
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, `rgb(${r + 10},${g + 10},${b + 10})`);
    grad.addColorStop(1, `rgb(${Math.max(0, r - 8)},${Math.max(0, g - 8)},${Math.max(0, b - 8)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // cloth weave
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#fff';
    for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
    ctx.globalAlpha = 0.035;
    for (let x = 0; x < W; x += 3) ctx.fillRect(x, 0, 1, H);
    ctx.globalAlpha = 1;
    // spine shadow
    const sp = ctx.createLinearGradient(0, 0, 26, 0);
    sp.addColorStop(0, 'rgba(0,0,0,.28)');
    sp.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sp;
    ctx.fillRect(0, 0, 26, H);
    // icon on a paper label, near the top so it peeks out of the shelf's pocket
    const x = 34;
    const y = 32;
    const size = 64;
    ctx.fillStyle = '#f6f4ee';
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 16);
    ctx.fill();
    if (ic) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x + 8, y + 8, size - 16, size - 16, 9);
      ctx.clip();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(ic, x + 8, y + 8, size - 16, size - 16);
      ctx.restore();
    }
    const ink = 'rgba(255,255,255,.94)';
    const sub = 'rgba(255,255,255,.58)';
    ctx.textBaseline = 'top';
    ctx.font = '400 12px "JetBrains Mono", monospace';
    ctx.fillStyle = sub;
    const tag = 'offline library';
    ctx.fillText(tag, W - 30 - ctx.measureText(tag).width, y + 4);
    ctx.fillText('.zim', W - 30 - ctx.measureText('.zim').width, y + 22);
    // title in a book face
    ctx.fillStyle = ink;
    ctx.font = '500 31px "Noto Serif", Georgia, serif';
    const lines = coverLines(ctx, title, W - 68, 4);
    let ty = 128;
    for (const l of lines) {
      ctx.fillText(l, x, ty);
      ty += 39;
    }
    // a rule, then what is inside
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.fillRect(x, ty + 14, 44, 1.5);
    ctx.font = '400 12px "JetBrains Mono", monospace';
    ctx.fillStyle = sub;
    const facts = [extra?.language?.split(',').slice(0, 3).join(' · '), extra?.count ? `${extra.count.toLocaleString('en')} entries` : ''].filter(Boolean).join('  ·  ');
    if (facts) ctx.fillText(facts, x, ty + 30);
    if (author) ctx.fillText(author.slice(0, 32), x, H - 48);
    ic?.close?.();
    return await new Promise((res, rej) => c.toBlob((bl) => (bl ? res(bl) : rej(new Error('cover'))), 'image/png'));
  } catch {
    return generatedCover(title, 'zim', author);
  }
}

function coverLines(ctx: CanvasRenderingContext2D, text: string, max: number, limit: number) {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > max && line) {
      out.push(line);
      line = w;
    } else line = t;
  }
  if (line) out.push(line);
  if (out.length > limit) {
    out.length = limit;
    out[limit - 1] = out[limit - 1].replace(/\s*\S*$/, '') + '…';
  }
  return out;
}

/** Title, maker and cover from inside an archive (used when it is added to the shelf). */
export async function archiveMeta(z: Zim, fallback: string) {
  const i = await z.info();
  const title = i.title || fallback;
  return { title, author: i.creator, cover: await zimCover(title, i.icon, i.creator, { language: i.language, count: i.count }) };
}

/** Articles already taken from an archive, most recently read first. */
export const articlesOf = (archiveId: string) =>
  getState()
    .docs.filter((d) => d.zim?.archive === archiveId)
    .sort((a, b) => b.openedAt - a.openedAt);

/** An entry from a link kept in an article ("ns/path"), trying the archive's two layouts. */
export async function entryForRef(z: Zim, ref: string): Promise<ZimEntry | null> {
  let r = ref;
  try { r = decodeURIComponent(ref); } catch {}
  const m = /^([A-Z-])\/(.*)$/.exec(r);
  const ns = m ? m[1] : z.articleNs;
  const path = m ? m[2] : r;
  const tries: [string, string][] = [[ns, path]];
  const inner = /^([A-Z-])\/(.+)$/.exec(path);
  if (inner) tries.push([inner[1], inner[2]]);
  tries.push([z.articleNs, path]);
  for (const [n, p] of tries) {
    const i = await z.find(n, p);
    if (i !== null) return z.resolve(await z.entry(i));
  }
  return null;
}

/** Open (taking it from the archive the first time) the article a link points to. */
export async function articleFor(archive: DocMeta, ref: string): Promise<DocMeta> {
  const z = await openArchive(archive);
  const e = await entryForRef(z, ref);
  if (!e || !readable(e.mime)) throw new Error('That page is not in this archive.');
  const info = await z.info();
  return importZimEntry(z, e, { title: info.title, creator: info.creator }, archive.id);
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Article';

const toDataUrl = (bytes: Uint8Array, mime: string) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(new Blob([bytes.slice()], { type: mime }));
  });

// page furniture of the common scrapers (Wikipedia/mwoffliner, Gutenberg, StackExchange, …) that is not part of the text
export const CHROME = [
  'script', 'style', 'link', 'meta', 'noscript', 'iframe', 'nav', 'footer', 'form', 'button', 'input',
  '.mw-editsection', '.navbox', '.vertical-navbox', '.noprint', '.mw-jump-link', '.catlinks', '#mw-navigation',
  '.metadata', '.mw-empty-elt', '.ambox', '#kiwix-footer', '.kiwix-footer', '#toc', '.toc', '.hatnote', '.mwe-math-fallback-image-inline',
];

const MAX_IMAGE = 1_500_000;
const MAX_IMAGES_TOTAL = 12_000_000;

/** A self-contained, readable HTML page: furniture removed, pictures carried inside, links to other entries turned into text. */
export async function entryHtml(z: Zim, e: ZimEntry, bytes: Uint8Array, source?: string, keepLinks = false): Promise<{ html: string; title: string; epub?: ZimEntry }> {
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html');
  const title = (doc.querySelector('h1')?.textContent || doc.title || e.title || e.path).trim();
  doc.querySelectorAll(CHROME.join(',')).forEach((n) => n.remove());

  // a book's landing page (Gutenberg) links to the EPUB in the same archive: when the page itself is short, the book is wanted
  let epub: ZimEntry | undefined;
  const text = (doc.body?.textContent ?? '').replace(/\s+/g, ' ');
  if (text.length < 4000) {
    for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
      const href = a.getAttribute('href') ?? '';
      if (!/\.epub(\?|#|$)/i.test(href)) continue;
      const t = await entryForLink(z, e, href).catch(() => null);
      if (t?.mime === 'application/epub+zip') {
        epub = t;
        break;
      }
    }
  }

  // pictures: looked up and read a few at a time (an article with dozens of them opens in a fraction of the time it took one by one),
  // then kept in the page's own order until the budget for one page is spent
  const imgs = Array.from(doc.querySelectorAll('img'));
  const got: ({ bytes: Uint8Array; mime: string } | null)[] = new Array(imgs.length).fill(null);
  let nextImg = 0;
  const worker = async () => {
    while (nextImg < imgs.length) {
      const k = nextImg++;
      const img = imgs[k];
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      try {
        const t = joinPath(e.path, src) !== null ? await entryForLink(z, e, src) : null;
        if (!t || !/^image\//.test(t.mime)) continue;
        const { bytes: ib } = await z.content(t);
        got[k] = { bytes: ib, mime: t.mime };
      } catch {
        /* left out */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, imgs.length) }, worker));
  let total = 0;
  for (let k = 0; k < imgs.length; k++) {
    const img = imgs[k];
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
    const g = got[k];
    if (!g || g.bytes.length > MAX_IMAGE || total + g.bytes.length > MAX_IMAGES_TOTAL) {
      img.remove();
      continue;
    }
    total += g.bytes.length;
    img.setAttribute('src', await toDataUrl(g.bytes, g.mime));
  }

  // links to other entries: when the archive is on the shelf they open the linked article ("#zim:ns/path", handled by the
  // reader); otherwise they cannot be followed, so their words are kept and the link dropped
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#') || /^https?:/i.test(href)) continue;
    const p = keepLinks ? joinPath(e.path, href) : null;
    if (p) {
      a.setAttribute('href', '#zim:' + encodeURIComponent(e.ns + '/' + p));
      a.removeAttribute('target');
      continue;
    }
    a.replaceWith(...Array.from(a.childNodes));
  }

  const body = doc.body?.innerHTML ?? '';
  const head = doc.querySelector('h1') ? '' : `<h1>${title.replace(/</g, '&lt;')}</h1>`;
  const foot = source ? `<p><small>${source.replace(/</g, '&lt;')}</small></p>` : '';
  return { html: `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title></head><body>${head}${body}${foot}</body></html>`, title, epub };
}

/** Add an entry to the library: books (EPUB/PDF) as they are, articles as a clean page. */
export async function importZimEntry(z: Zim, e: ZimEntry, archive: { title?: string; creator?: string }, archiveId?: string): Promise<DocMeta> {
  const { entry, bytes } = await z.content(e);
  if (archiveId) {
    const had = getState().docs.find((d) => d.zim?.archive === archiveId && d.zim.path === entry.path && d.zim.ns === entry.ns);
    if (had) return had;
    const m = await importEntry(z, e, entry, bytes, archive, true);
    const zim = { archive: archiveId, path: entry.path, ns: entry.ns };
    await patchDoc(m.id, { zim });
    return { ...m, zim };
  }
  return importEntry(z, e, entry, bytes, archive, false);
}

async function importEntry(z: Zim, e: ZimEntry, entry: ZimEntry, bytes: Uint8Array, archive: { title?: string; creator?: string }, keepLinks: boolean): Promise<DocMeta> {
  const name = safeName(entry.title || e.title);
  if (entry.mime === 'application/epub+zip') return importFile(new Blob([bytes.slice()], { type: entry.mime }), `${name}.epub`);
  if (entry.mime === 'application/pdf') return importFile(new Blob([bytes.slice()], { type: entry.mime }), `${name}.pdf`);
  if (!isHtml(entry.mime)) return importFile(new Blob([bytes.slice()], { type: 'text/plain' }), `${name}.txt`, { title: entry.title });
  const source = archive.title ? `From ${archive.title}${archive.creator && archive.creator !== archive.title ? ` · ${archive.creator}` : ''} (offline archive)` : undefined;
  const page = await entryHtml(z, entry, bytes, source, keepLinks);
  if (page.epub) {
    const { bytes: eb } = await z.content(page.epub);
    return importFile(new Blob([eb.slice()], { type: 'application/epub+zip' }), `${safeName(page.title)}.epub`);
  }
  return importFile(new Blob([page.html], { type: 'text/html' }), `${safeName(page.title)}.html`, { title: page.title, author: archive.creator });
}

// ------------------------------------------------------------------ previews for the archive's cards

export interface ZimPreview {
  /** the article's first real picture, as an object URL */
  img?: string;
  /** its opening words */
  text?: string;
}
const previews = new Map<string, Promise<ZimPreview>>();
let running = 0;
const waiting: (() => void)[] = [];
const slot = async () => {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  running++;
};
const release = () => {
  running--;
  waiting.shift()?.();
};

/** A card's picture and opening words, read from the article itself (two at a time, each once per visit). */
export function zimPreview(z: Zim, key: string, entry: () => Promise<ZimEntry | null>): Promise<ZimPreview> {
  let p = previews.get(key);
  if (!p) {
    p = (async () => {
      await slot();
      try {
        const e = await entry();
        if (!e || !isHtml(e.mime)) return {};
        const { entry: r, bytes } = await z.content(e);
        const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html');
        doc.querySelectorAll(CHROME.join(',') + ',table.infobox td:empty,.navbox,.hatnote').forEach((n) => n.remove());
        const out: ZimPreview = {};
        for (const para of Array.from(doc.querySelectorAll('p'))) {
          const t = (para.textContent ?? '').replace(/\[[^\]]{1,12}\]/g, '').replace(/\s+/g, ' ').trim();
          if (t.length < 50) continue;
          out.text = t.length > 200 ? t.slice(0, 200).replace(/\s+\S*$/, '') + '…' : t;
          break;
        }
        let tried = 0;
        for (const img of Array.from(doc.querySelectorAll('img'))) {
          if (tried >= 5) break;
          const w = Number(img.getAttribute('width') || 0);
          const h = Number(img.getAttribute('height') || 0);
          const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
          // icons, flags and little symbols are not the article's picture
          if ((w && w < 64) || (h && h < 48) || /\.svg(\.png)?$/i.test(src) || joinPath(r.path, src) === null) continue;
          tried++;
          const t = await entryForLink(z, r, src).catch(() => null);
          if (!t || !/^image\/(jpeg|png|webp|gif)/.test(t.mime)) continue;
          const { bytes: ib } = await z.content(t).catch(() => ({ bytes: new Uint8Array() }));
          if (ib.length < 1200 || ib.length > 900_000) continue;
          out.img = URL.createObjectURL(new Blob([ib as Uint8Array<ArrayBuffer>], { type: t.mime }));
          break;
        }
        return out;
      } catch {
        return {};
      } finally {
        release();
      }
    })();
    previews.set(key, p);
  }
  return p;
}
