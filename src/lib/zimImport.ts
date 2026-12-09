// Turning one entry of a ZIM archive into a document on the shelf.
import { entryForLink, isHtml, joinPath, type Zim, type ZimEntry } from './formats/zim';
import { importFile } from './library';
import type { DocMeta } from './types';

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
export async function entryHtml(z: Zim, e: ZimEntry, bytes: Uint8Array, source?: string): Promise<{ html: string; title: string; epub?: ZimEntry }> {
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

  // links inside the archive cannot be followed from the shelf copy: keep their words, drop the link
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#') || /^https?:/i.test(href)) continue;
    a.replaceWith(...Array.from(a.childNodes));
  }

  const body = doc.body?.innerHTML ?? '';
  const head = doc.querySelector('h1') ? '' : `<h1>${title.replace(/</g, '&lt;')}</h1>`;
  const foot = source ? `<p><small>${source.replace(/</g, '&lt;')}</small></p>` : '';
  return { html: `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title></head><body>${head}${body}${foot}</body></html>`, title, epub };
}

/** Add an entry to the library: books (EPUB/PDF) as they are, articles as a clean page. */
export async function importZimEntry(z: Zim, e: ZimEntry, archive: { title?: string; creator?: string }): Promise<DocMeta> {
  const { entry, bytes } = await z.content(e);
  const name = safeName(entry.title || e.title);
  if (entry.mime === 'application/epub+zip') return importFile(new Blob([bytes.slice()], { type: entry.mime }), `${name}.epub`);
  if (entry.mime === 'application/pdf') return importFile(new Blob([bytes.slice()], { type: entry.mime }), `${name}.pdf`);
  if (!isHtml(entry.mime)) return importFile(new Blob([bytes.slice()], { type: 'text/plain' }), `${name}.txt`, { title: entry.title });
  const source = archive.title ? `From ${archive.title}${archive.creator && archive.creator !== archive.title ? ` · ${archive.creator}` : ''} (offline archive)` : undefined;
  const page = await entryHtml(z, entry, bytes, source);
  if (page.epub) {
    const { bytes: eb } = await z.content(page.epub);
    return importFile(new Blob([eb.slice()], { type: 'application/epub+zip' }), `${safeName(page.title)}.epub`);
  }
  return importFile(new Blob([page.html], { type: 'text/html' }), `${safeName(page.title)}.html`, { title: page.title, author: archive.creator });
}
