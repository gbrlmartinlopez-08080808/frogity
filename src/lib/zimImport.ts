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

/** A cover for an archive: the usual typographic cover with the archive's own icon on it. */
export async function zimCover(title: string, icon?: Blob, author?: string): Promise<Blob> {
  const base = await generatedCover(title, 'zim', author);
  if (!icon) return base;
  try {
    const [bg, ic] = await Promise.all([createImageBitmap(base), createImageBitmap(icon)]);
    const c = document.createElement('canvas');
    c.width = bg.width;
    c.height = bg.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bg, 0, 0);
    // in place of the small format glyph at the top, where the cover peeks out of the shelf's pocket
    const size = 60;
    const x = 26;
    const y = 26;
    ctx.fillStyle = ctx.getImageData(8, 8, 1, 1).data.slice(0, 3).reduce((a, v, i) => a + (i ? ',' : '') + v, 'rgb(') + ')';
    ctx.fillRect(x - 4, y - 4, size + 8, size + 8);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, size * 0.22);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(ic, x, y, size, size);
    ctx.restore();
    return await new Promise((r) => c.toBlob((b) => r(b ?? base), 'image/png'));
  } catch {
    return base;
  }
}

/** Title, maker and cover from inside an archive (used when it is added to the shelf). */
export async function archiveMeta(z: Zim, fallback: string) {
  const i = await z.info();
  const title = i.title || fallback;
  return { title, author: i.creator, cover: await zimCover(title, i.icon, i.creator) };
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

  let total = 0;
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    const t = joinPath(e.path, src) !== null ? await entryForLink(z, e, src).catch(() => null) : null;
    if (!t || !/^image\//.test(t.mime)) {
      img.remove();
      continue;
    }
    try {
      const { bytes: ib } = await z.content(t);
      if (ib.length > MAX_IMAGE || total + ib.length > MAX_IMAGES_TOTAL) {
        img.remove();
        continue;
      }
      total += ib.length;
      img.setAttribute('src', await toDataUrl(ib, t.mime));
    } catch {
      img.remove();
    }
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
