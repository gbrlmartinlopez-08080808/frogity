// Reader for ZIM files (the offline archive format used by Kiwix: Wikipedia, Wikisource, Project Gutenberg, …).
// The file is never read whole: every lookup reads only the few bytes it needs with Blob.slice, so a
// multi-gigabyte archive opens instantly and costs no memory. Format: https://wiki.openzim.org/wiki/ZIM_file_format
import { decompress as zstd } from '../vendor/fzstd';

const MAGIC = 72173914;

export interface ZimEntry {
  index: number;
  ns: string;
  path: string;
  title: string;
  mime: string;
  /** set for a redirect: the index of the entry it points to */
  redirect?: number;
  cluster?: number;
  blob?: number;
}

export interface ZimInfo {
  title: string;
  description?: string;
  language?: string;
  creator?: string;
  date?: string;
  count: number;
  /** true for archives written with the newer layout where everything readable is in namespace C */
  newNs: boolean;
  icon?: Blob;
}

export class ZimError extends Error {}

/** Where the archive's bytes come from: a Blob (browser file picker), or a native reader for a file picked on Android. */
export interface ZimSource {
  size: number;
  read(pos: number, len: number): Promise<Uint8Array>;
}

/**
 * Small reads go through a page cache: a search touches many neighbouring pointers and directory entries,
 * and on Android each read is a trip across the native bridge.
 */
export function pagedSource(src: ZimSource, page = 16384, keep = 192): ZimSource {
  const pages = new Map<number, Promise<Uint8Array>>();
  const get = (n: number) => {
    let p = pages.get(n);
    if (p) {
      pages.delete(n);
      pages.set(n, p);
      return p;
    }
    p = src.read(n * page, Math.min(page, src.size - n * page));
    pages.set(n, p);
    p.catch(() => pages.delete(n));
    while (pages.size > keep) pages.delete(pages.keys().next().value!);
    return p;
  };
  return {
    size: src.size,
    async read(pos, len) {
      if (len > page * 4) return src.read(pos, len);
      const a = Math.floor(pos / page);
      const b = Math.floor((pos + Math.max(0, len - 1)) / page);
      const out = new Uint8Array(len);
      for (let n = a; n <= b; n++) {
        const pg = await get(n);
        const from = Math.max(pos, n * page);
        const to = Math.min(pos + len, n * page + pg.length);
        if (to > from) out.set(pg.subarray(from - n * page, to - n * page), from - pos);
      }
      return out;
    },
  };
}

const blobSource = (b: Blob): ZimSource => ({ size: b.size, read: async (pos, len) => new Uint8Array(await b.slice(pos, Math.min(b.size, pos + len)).arrayBuffer()) });

const utf8 = new TextDecoder('utf-8');
const enc = new TextEncoder();

function cmpBytes(a: Uint8Array, b: Uint8Array) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export class Zim {
  private constructor(
    private file: ZimSource,
    readonly entryCount: number,
    private clusterCount: number,
    private pathPtrPos: number,
    private titlePtrPos: number,
    private clusterPtrPos: number,
    private checksumPos: number,
    readonly mainIndex: number | null,
    private mimes: string[],
    readonly minor: number,
  ) {}

  private entries = new Map<number, ZimEntry>();
  /** where the title-ordered list of entry indices lives: a file offset, or in memory */
  private titles: { pos: number; count: number } | { mem: Uint32Array; count: number } | null = null;
  private clusters = new Map<number, Promise<{ data: Uint8Array; offs: number[] }>>();
  private clusterOrder: number[] = [];

  static async open(input: Blob | ZimSource): Promise<Zim> {
    const file = pagedSource(input instanceof Blob ? blobSource(input) : input);
    if (file.size < 80) throw new ZimError('This file is too small to be a ZIM archive.');
    const h = new DataView((await file.read(0, 80)).slice().buffer);
    if (h.getUint32(0, true) !== MAGIC) throw new ZimError('This is not a ZIM file.');
    const major = h.getUint16(4, true);
    if (major !== 5 && major !== 6) throw new ZimError(`ZIM version ${major} is not supported.`);
    const minor = h.getUint16(6, true);
    const u64 = (o: number) => Number(h.getBigUint64(o, true));
    const main = h.getUint32(64, true);
    const mimePos = u64(56);
    // the MIME list sits right after the header and is short; read a generous chunk
    const mb = await file.read(mimePos, Math.min(file.size - mimePos, 8192));
    const mimes: string[] = [];
    let s = 0;
    for (let i = 0; i < mb.length; i++) {
      if (mb[i] !== 0) continue;
      if (i === s) break;
      mimes.push(utf8.decode(mb.subarray(s, i)));
      s = i + 1;
    }
    return new Zim(file, h.getUint32(24, true), h.getUint32(28, true), u64(32), u64(40), u64(48), u64(72), main === 0xffffffff ? null : main, mimes, minor);
  }

  /** Bytes at pos, as a fresh array (offset 0) so DataViews over .buffer line up. */
  private async read(pos: number, len: number) {
    const b = await this.file.read(pos, Math.max(0, Math.min(this.file.size - pos, len)));
    return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice();
  }

  /** The directory entry at a position in the path-sorted list. */
  async entry(index: number): Promise<ZimEntry> {
    const hit = this.entries.get(index);
    if (hit) return hit;
    if (index < 0 || index >= this.entryCount) throw new ZimError('Entry out of range.');
    const p = new DataView((await this.read(this.pathPtrPos + index * 8, 8)).buffer);
    const pos = Number(p.getBigUint64(0, true));
    let b = await this.read(pos, 512);
    const dv = () => new DataView(b.buffer, b.byteOffset, b.byteLength);
    const mimeIdx = dv().getUint16(0, true);
    const isRedirect = mimeIdx === 0xffff;
    const start = isRedirect ? 12 : 16;
    // path and title are NUL-terminated; grow the read if a long title runs past it
    const strings = async () => {
      for (;;) {
        const a = b.indexOf(0, start);
        const z = a < 0 ? -1 : b.indexOf(0, a + 1);
        if (z >= 0) return [a, z];
        if (b.length < 512 || b.length > 65536) throw new ZimError('Damaged directory entry.');
        b = await this.read(pos, b.length * 4);
      }
    };
    const [a, z] = await strings();
    const path = utf8.decode(b.subarray(start, a));
    const title = utf8.decode(b.subarray(a + 1, z)) || path;
    const e: ZimEntry = {
      index,
      ns: String.fromCharCode(b[3]),
      path,
      title,
      mime: isRedirect ? '' : this.mimes[mimeIdx] ?? '',
    };
    if (isRedirect) e.redirect = dv().getUint32(8, true);
    else if (mimeIdx < 0xfffd) {
      e.cluster = dv().getUint32(8, true);
      e.blob = dv().getUint32(12, true);
    }
    this.entries.set(index, e);
    return e;
  }

  /** Follows redirects (a few hops at most). */
  async resolve(e: ZimEntry): Promise<ZimEntry> {
    for (let i = 0; i < 8 && e.redirect !== undefined; i++) e = await this.entry(e.redirect);
    return e;
  }

  /**
   * The title index. Older archives point to it from the header; newer ones (libzim 7+) leave that empty and
   * keep it as the entry X/listing/titleOrdered/v1 (front articles only), normally in an uncompressed cluster,
   * so its position in the file can be worked out and it is still read a few bytes at a time.
   */
  private async titleIndex() {
    if (this.titles) return this.titles;
    if (this.titlePtrPos > 0 && this.titlePtrPos < this.file.size) return (this.titles = { pos: this.titlePtrPos, count: this.entryCount });
    for (const p of ['listing/titleOrdered/v1', 'listing/titleOrdered/v0']) {
      const i = await this.find('X', p);
      if (i === null) continue;
      const e = await this.resolve(await this.entry(i));
      if (e.cluster === undefined || e.blob === undefined) continue;
      const ptr = new DataView((await this.read(this.clusterPtrPos + e.cluster * 8, 8)).buffer);
      const start = Number(ptr.getBigUint64(0, true));
      const info = (await this.read(start, 1))[0];
      if ((info & 0x0f) <= 1) {
        const ext = (info & 0x10) !== 0;
        const w = ext ? 8 : 4;
        const o = new DataView((await this.read(start + 1 + e.blob * w, 2 * w)).buffer);
        const a = ext ? Number(o.getBigUint64(0, true)) : o.getUint32(0, true);
        const b = ext ? Number(o.getBigUint64(8, true)) : o.getUint32(4, true);
        return (this.titles = { pos: start + 1 + a, count: Math.floor((b - a) / 4) });
      }
      const bytes = (await this.content(e)).bytes;
      const mem = new Uint32Array(bytes.slice().buffer, 0, Math.floor(bytes.length / 4));
      return (this.titles = { mem, count: mem.length });
    }
    throw new ZimError('This ZIM file has no title index, so it cannot be searched.');
  }

  private async entryByTitleRank(rank: number) {
    const t = await this.titleIndex();
    if ('mem' in t) return this.entry(t.mem[rank]);
    const p = new DataView((await this.read(t.pos + rank * 4, 4)).buffer);
    return this.entry(p.getUint32(0, true));
  }

  /** Index of an entry by namespace and path, or null. */
  async find(ns: string, path: string): Promise<number | null> {
    const key = enc.encode(ns + path);
    let lo = 0;
    let hi = this.entryCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = await this.entry(mid);
      const c = cmpBytes(enc.encode(e.ns + e.path), key);
      if (c === 0) return mid;
      if (c < 0) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  private async cluster(n: number) {
    let c = this.clusters.get(n);
    if (!c) {
      c = this.loadCluster(n);
      this.clusters.set(n, c);
      this.clusterOrder.push(n);
      // keep a handful of decompressed clusters; one cluster holds many neighbouring articles
      while (this.clusterOrder.length > 6) this.clusters.delete(this.clusterOrder.shift()!);
      c.catch(() => this.clusters.delete(n));
    }
    return c;
  }

  private async loadCluster(n: number) {
    if (n >= this.clusterCount) throw new ZimError('Cluster out of range.');
    const ptrs = new DataView((await this.read(this.clusterPtrPos + n * 8, 16)).buffer);
    const start = Number(ptrs.getBigUint64(0, true));
    let end = n + 1 < this.clusterCount ? Number(ptrs.getBigUint64(8, true)) : this.checksumPos;
    if (!(end > start)) end = this.checksumPos > start ? this.checksumPos : this.file.size;
    const raw = await this.read(start, end - start);
    const info = raw[0];
    const comp = info & 0x0f;
    const ext = (info & 0x10) !== 0;
    let data: Uint8Array;
    if (comp === 0 || comp === 1) data = raw.subarray(1);
    else if (comp === 5) data = zstd(raw.subarray(1));
    else if (comp === 4) throw new ZimError('This ZIM file uses an older compression (xz). Download a recent copy of it from the Kiwix library.');
    else throw new ZimError('This ZIM file uses a compression Frogity cannot read.');
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const w = ext ? 8 : 4;
    const at = (o: number) => (ext ? Number(dv.getBigUint64(o, true)) : dv.getUint32(o, true));
    const first = at(0);
    const offs: number[] = [];
    for (let o = 0; o < first; o += w) offs.push(at(o));
    return { data, offs };
  }

  /** The bytes of an entry (after redirects). */
  async content(e: ZimEntry): Promise<{ entry: ZimEntry; bytes: Uint8Array }> {
    const r = await this.resolve(e);
    if (r.cluster === undefined || r.blob === undefined) throw new ZimError('This entry has no content.');
    const c = await this.cluster(r.cluster);
    const a = c.offs[r.blob];
    const b = c.offs[r.blob + 1];
    if (a === undefined || b === undefined) throw new ZimError('Damaged ZIM entry.');
    return { entry: r, bytes: c.data.slice(a, b) };
  }

  /** Readable namespace: 'C' in the newer layout, 'A' in the older one. */
  get articleNs() {
    return this.minor >= 1 ? 'C' : 'A';
  }

  async metadata(name: string): Promise<string | undefined> {
    const i = await this.find('M', name);
    if (i === null) return undefined;
    try {
      return utf8.decode((await this.content(await this.entry(i))).bytes).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  async info(): Promise<ZimInfo> {
    const [title, description, language, creator, date] = await Promise.all(['Title', 'Description', 'Language', 'Creator', 'Date'].map((k) => this.metadata(k)));
    let icon: Blob | undefined;
    for (const k of ['Illustration_48x48@1', 'Illustration_96x96@1']) {
      const i = await this.find('M', k);
      if (i === null) continue;
      try {
        icon = new Blob([(await this.content(await this.entry(i))).bytes.slice()], { type: 'image/png' });
        break;
      } catch {}
    }
    if (!icon) {
      const i = (await this.find('-', 'favicon')) ?? (await this.find('I', 'favicon.png'));
      if (i !== null) try { icon = new Blob([(await this.content(await this.entry(i))).bytes.slice()], { type: 'image/png' }); } catch {}
    }
    return { title: title ?? '', description, language, creator, date, count: this.entryCount, newNs: this.minor >= 1, icon };
  }

  async mainPage(): Promise<ZimEntry | null> {
    if (this.mainIndex !== null) {
      try { return await this.resolve(await this.entry(this.mainIndex)); } catch {}
    }
    const i = await this.find('W', 'mainPage');
    return i === null ? null : this.resolve(await this.entry(i));
  }

  /**
   * Readable entries whose title starts with `prefix`, in title order. Titles are compared as bytes,
   * so the search is tried as typed, then with a capital first letter, then all lower case.
   */
  async search(prefix: string, limit = 40): Promise<ZimEntry[]> {
    const ns = this.articleNs;
    const variants = Array.from(new Set([prefix, prefix.charAt(0).toUpperCase() + prefix.slice(1), prefix.toLowerCase(), prefix.toUpperCase()])).filter(Boolean);
    const seen = new Set<number>();
    const out: ZimEntry[] = [];
    for (const v of variants) {
      const key = enc.encode(ns + v);
      const count = (await this.titleIndex()).count;
      let lo = 0;
      let hi = count;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const e = await this.entryByTitleRank(mid);
        if (cmpBytes(enc.encode(e.ns + e.title), key) < 0) lo = mid + 1;
        else hi = mid;
      }
      for (let r = lo, scanned = 0; r < count && out.length < limit && scanned < limit * 4; r++, scanned++) {
        const e = await this.entryByTitleRank(r);
        if (e.ns !== ns || !e.title.startsWith(v)) break;
        const t = await this.resolve(e).catch(() => null);
        if (!t || !readable(t.mime) || seen.has(t.index)) continue;
        seen.add(t.index);
        out.push({ ...t, title: e.title });
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  /** A few pages picked at random among the archive's articles (redirects, pictures and other files left out). */
  async randomPages(n = 10): Promise<ZimEntry[]> {
    const count = (await this.titleIndex()).count;
    const ns = this.articleNs;
    const out: ZimEntry[] = [];
    const tried = new Set<number>();
    for (let k = 0; k < n * 6 && out.length < n && tried.size < count; k++) {
      const r = Math.floor(Math.random() * count);
      if (tried.has(r)) continue;
      tried.add(r);
      const e = await this.entryByTitleRank(r);
      if (e.ns !== ns || e.redirect !== undefined || !isHtml(e.mime)) continue;
      out.push(e);
    }
    return out;
  }

  /** Readable entries in title order from a rank, for browsing an archive without a useful main page. */
  async browse(from = 0, limit = 40): Promise<{ items: ZimEntry[]; next: number | null }> {
    const ns = this.articleNs;
    const count = (await this.titleIndex()).count;
    // jump to the first entry of the readable namespace
    if (from === 0) {
      let lo = 0;
      let hi = count;
      const key = enc.encode(ns);
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const e = await this.entryByTitleRank(mid);
        if (cmpBytes(enc.encode(e.ns + e.title), key) < 0) lo = mid + 1;
        else hi = mid;
      }
      from = lo;
    }
    const items: ZimEntry[] = [];
    let r = from;
    for (; r < count && items.length < limit && r < from + limit * 6; r++) {
      const e = await this.entryByTitleRank(r);
      if (e.ns !== ns) return { items, next: null };
      if (e.redirect !== undefined || !readable(e.mime)) continue;
      items.push(e);
    }
    return { items, next: r < count ? r : null };
  }
}

export const isHtml = (mime: string) => /^text\/html/.test(mime) || mime === 'application/xhtml+xml';
export const readable = (mime: string) => isHtml(mime) || mime === 'application/epub+zip' || mime === 'application/pdf' || mime === 'text/plain';

/** Resolve a link found in the entry at `from` (paths are relative inside the archive). */
export function joinPath(from: string, href: string): string | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')) return null;
  let h = href.split('#')[0].split('?')[0];
  try { h = decodeURIComponent(h); } catch {}
  if (!h) return null;
  const parts = h.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const seg of h.replace(/^\/+/, '').split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

/** Find an entry from a link, trying the archive's two layouts (C/path, or A|I|-/path with a namespace prefix). */
export async function entryForLink(z: Zim, from: ZimEntry, href: string): Promise<ZimEntry | null> {
  const p = joinPath(from.path, href);
  if (p === null) return null;
  const tries: [string, string][] = [[from.ns, p]];
  const m = /^([A-Z-])\/(.+)$/.exec(p);
  if (m) tries.push([m[1], m[2]]);
  if (z.articleNs === 'C') tries.push(['C', p]);
  else for (const ns of ['A', 'I', '-']) tries.push([ns, p]);
  for (const [ns, path] of tries) {
    const i = await z.find(ns, path);
    if (i !== null) return z.resolve(await z.entry(i));
  }
  return null;
}
