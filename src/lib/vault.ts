// A second copy of the library in the app's own files folder.
//
// The library lives in the web view's storage (IndexedDB). Android treats that storage as something it may throw away when the
// phone runs low on space, and when it does, it throws all of it away at once: books, progress, settings, everything, and the
// app starts again at the welcome screen. The app's own files folder is never cleared that way (only by "Clear storage" or by
// uninstalling), so every change is copied there a moment after it is made, and if the web storage is ever found empty while
// this copy is not, the copy is put back before the app starts.

import { Capacitor } from '@capacitor/core';

type Fs = typeof import('@capacitor/filesystem');
type Entry = { f: string; t: 'j' | 'b'; s?: number; m?: string };
type Index = Record<string, Entry>;

/** What is copied. Of the 'cache' store only what takes long to make again (see `kept`). */
export const MIRRORED = ['docs', 'files', 'blobs', 'kv', 'marks', 'days', 'cache'] as const;
type Mirrored = (typeof MIRRORED)[number];
/**
 * The parts of the 'cache' store worth keeping: a book's Liquid view (and its pages while it is being made) and the pages read from
 * pictures. Made again they would cost minutes per book, and a book is converted once, never again when it is opened. The rest
 * (search text, catalogue pages) is quick to make and is not copied.
 */
export const kept = (key: string) => /:(lq\d+|ocr|ocrblocks|imgocr)$|^(lqpg|ocrpg):/.test(key);
const ROOT = 'vault';
/** 2: Liquid views and read pages are copied too */
const FORMAT = 2;
/** files bigger than this are not copied (a whole offline Wikipedia would fill the phone twice) */
const MAX_BYTES = 400 * 1024 * 1024;
const CHUNK = 3 * 1024 * 1024; // a multiple of 3, so the base64 pieces join up

const isMirrored = (s: string): s is Mirrored => (MIRRORED as readonly string[]).includes(s);

export function vaultOn(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  try { return localStorage.getItem('vault:test') === '1'; } catch { return false; }
}

let fsp: Promise<Fs> | null = null;
const fs = () => (fsp ??= import('@capacitor/filesystem'));

/** a short, stable file name for any key */
function nameFor(key: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    b ^= b >>> 13;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// ---------- what changed ----------

const pending = new Map<Mirrored, Set<string> | 'all'>();
let quiet = 0; // > 0 while the copy itself is being put back (those writes are not changes)
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<void> | null = null;

function schedule(ms = 1500) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void flush(); }, ms);
}

/** A write or delete of `key` in `store` went through. */
export function touched(store: string, key: IDBValidKey | IDBKeyRange | undefined) {
  if (!isMirrored(store) || quiet || !vaultOn()) return;
  if (store === 'cache' && typeof key === 'string' && !kept(key)) return;
  const cur = pending.get(store);
  if (cur === 'all') return;
  if (key === undefined || key instanceof IDBKeyRange) pending.set(store, 'all');
  else (cur ?? pending.set(store, new Set()).get(store) as Set<string>).add(String(key));
  schedule();
}

/** Everything in `store` may have changed (cleared, or a range deleted). */
export const touchedAll = (store: string) => touched(store, undefined);

// ---------- the copy's index ----------

const indexes = new Map<Mirrored, Index>();

async function readText(path: string): Promise<string | null> {
  const { Filesystem, Directory, Encoding } = await fs();
  try {
    const r = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    return typeof r.data === 'string' ? r.data : await r.data.text();
  } catch { return null; }
}

async function writeText(path: string, text: string) {
  const { Filesystem, Directory, Encoding } = await fs();
  // written beside, then moved over: a crash half-way leaves the old file, never half of a new one
  await Filesystem.writeFile({ path: path + '.tmp', data: text, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  await Filesystem.rename({ from: path + '.tmp', to: path, directory: Directory.Data, toDirectory: Directory.Data });
}

async function loadIndex(store: Mirrored): Promise<Index> {
  const have = indexes.get(store);
  if (have) return have;
  const text = await readText(`${ROOT}/${store}.json`);
  let idx: Index = {};
  try { if (text) idx = JSON.parse(text) as Index; } catch { idx = {}; }
  indexes.set(store, idx);
  return idx;
}

// ---------- turning values into files and back ----------

const blobToB64 = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); };
  r.onerror = () => rej(r.error);
  r.readAsDataURL(b);
});

function b64ToBlob(b64: string, type = ''): Blob {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type });
}

/** JSON can't hold pictures or bytes: those are written out as tagged base64 */
async function encode(v: unknown): Promise<unknown> {
  if (v instanceof Blob) return { __blob: await blobToB64(v), type: v.type };
  if (v instanceof ArrayBuffer) return { __ab: await blobToB64(new Blob([v])) };
  if (ArrayBuffer.isView(v)) return { __ta: v.constructor.name, b: await blobToB64(new Blob([v as ArrayBufferView<ArrayBuffer>])) };
  if (v instanceof Date) return { __date: v.toISOString() };
  if (Array.isArray(v)) return Promise.all(v.map(encode));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined && typeof x !== 'function') o[k] = await encode(x);
    return o;
  }
  return v;
}

function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.__blob === 'string') return b64ToBlob(o.__blob, String(o.type ?? ''));
    if (typeof o.__ab === 'string') return b64ToBlob(o.__ab).arrayBuffer();
    if (typeof o.__ta === 'string') {
      const C = (globalThis as unknown as Record<string, new (b: ArrayBuffer) => unknown>)[o.__ta];
      return b64ToBlob(String(o.b)).arrayBuffer().then((ab) => (C ? new C(ab) : new Uint8Array(ab)));
    }
    if (typeof o.__date === 'string') return new Date(o.__date);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) out[k] = decode(x);
    return out;
  }
  return v;
}

/** decoding can leave promises (array buffers) inside: wait for them */
async function settle(v: unknown): Promise<unknown> {
  if (v instanceof Promise) return settle(await v);
  if (Array.isArray(v)) return Promise.all(v.map(settle));
  if (v && typeof v === 'object' && !(v instanceof Blob) && !(v instanceof Date) && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = await settle(x);
    return o;
  }
  return v;
}

async function writeBlob(path: string, blob: Blob) {
  const { Filesystem, Directory } = await fs();
  const tmp = path + '.tmp';
  if (blob.size === 0) await Filesystem.writeFile({ path: tmp, data: '', directory: Directory.Data, recursive: true });
  for (let at = 0; at < blob.size; at += CHUNK) {
    const data = await blobToB64(blob.slice(at, at + CHUNK));
    if (at === 0) await Filesystem.writeFile({ path: tmp, data, directory: Directory.Data, recursive: true });
    else await Filesystem.appendFile({ path: tmp, data, directory: Directory.Data });
  }
  await Filesystem.rename({ from: tmp, to: path, directory: Directory.Data, toDirectory: Directory.Data });
}

async function readBlob(path: string, type = ''): Promise<Blob> {
  const { Filesystem, Directory } = await fs();
  if (Capacitor.isNativePlatform()) {
    // straight from the file (no base64 trip across the bridge): fine for books of any size
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Data });
    const r = await fetch(Capacitor.convertFileSrc(uri));
    if (!r.ok) throw new Error(`vault read ${r.status}`);
    const b = await r.blob();
    return type && b.type !== type ? new Blob([b], { type }) : b;
  }
  const r = await Filesystem.readFile({ path, directory: Directory.Data });
  return typeof r.data === 'string' ? b64ToBlob(r.data, type) : r.data;
}

async function remove(path: string) {
  const { Filesystem, Directory } = await fs();
  await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {});
}

// ---------- copying ----------

type Db = typeof import('./db');
let dbm: Promise<Db> | null = null;
const dbMod = () => (dbm ??= import('./db'));

async function copyKey(store: Mirrored, key: string, idx: Index, full: boolean): Promise<boolean> {
  const db = await dbMod();
  const value = await db.get<unknown>(store, key);
  const old = idx[key];
  const base = `${ROOT}/${store}/${nameFor(key)}`;
  if (value === undefined) {
    if (!old) return false;
    await remove(`${ROOT}/${store}/${old.f}`);
    delete idx[key];
    return true;
  }
  if (value instanceof Blob) {
    if (value.size > MAX_BYTES) return false;
    // the first full copy skips what is already there (same size and type)
    if (full && old?.t === 'b' && old.s === value.size && old.m === value.type) return false;
    await writeBlob(base + '.bin', value);
    if (old && old.f !== nameFor(key) + '.bin') await remove(`${ROOT}/${store}/${old.f}`);
    idx[key] = { f: nameFor(key) + '.bin', t: 'b', s: value.size, m: value.type };
    return true;
  }
  const text = JSON.stringify(await encode(value));
  if (full && old?.t === 'j' && old.s === text.length) return false;
  await writeText(base + '.json', text);
  if (old && old.f !== nameFor(key) + '.json') await remove(`${ROOT}/${store}/${old.f}`);
  idx[key] = { f: nameFor(key) + '.json', t: 'j', s: text.length };
  return true;
}

async function syncStore(store: Mirrored, keys: Set<string> | 'all') {
  const db = await dbMod();
  const idx = await loadIndex(store);
  const full = keys === 'all';
  let list = full ? [...new Set([...Object.keys(idx), ...(await db.keys(store, ''))])] : [...keys];
  if (store === 'cache') list = list.filter(kept);
  let changed = false;
  for (const key of list) {
    try { if (await copyKey(store, key, idx, full)) changed = true; } catch (e) { console.warn('vault copy', store, key, e); }
    // the index is saved every so often too, so a long first copy cut short keeps what it did
    if (changed && full && list.indexOf(key) % 40 === 39) await writeText(`${ROOT}/${store}.json`, JSON.stringify(idx));
  }
  if (changed) await writeText(`${ROOT}/${store}.json`, JSON.stringify(idx));
}

/** Copy every pending change now. */
export function flush(): Promise<void> {
  if (!vaultOn()) return Promise.resolve();
  if (flushing) return flushing.then(() => (pending.size ? flush() : undefined));
  if (timer) { clearTimeout(timer); timer = null; }
  flushing = (async () => {
    while (pending.size) {
      const [store, keys] = pending.entries().next().value as [Mirrored, Set<string> | 'all'];
      pending.delete(store);
      try { await syncStore(store, keys); } catch (e) { console.warn('vault sync', store, e); }
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

/** After the app has started: make sure the copy holds everything (the first time, and after an update of its format). */
let started = false;
export async function startVault() {
  if (!vaultOn() || started) return;
  started = true;
  try {
    // ask the web view to keep its storage too (it may say no; the copy is there either way)
    void navigator.storage?.persist?.().catch(() => false);
    const meta = await readText(`${ROOT}/meta.json`);
    let ok = false;
    try { ok = !!meta && (JSON.parse(meta) as { v?: number }).v === FORMAT; } catch { ok = false; }
    if (!ok) {
      for (const s of MIRRORED) pending.set(s, 'all');
      await flush();
      await writeText(`${ROOT}/meta.json`, JSON.stringify({ v: FORMAT, at: Date.now() }));
    }
  } catch (e) { console.warn('vault start', e); }
  const now = () => void flush();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && now());
  window.addEventListener('pagehide', now);
  if (Capacitor.isNativePlatform()) void import('@capacitor/app').then(({ App }) => App.addListener('pause', now)).catch(() => {});
}

/**
 * Before anything is read: if the web storage has lost the library but the copy has it, put the copy back.
 * Returns how many items were put back (0 when nothing was missing).
 */
export async function restoreIfLost(): Promise<number> {
  if (!vaultOn()) return 0;
  const db = await dbMod();
  if ((await db.get('kv', 'settings')) !== undefined) return 0;
  const kv = await loadIndex('kv');
  if (!kv.settings) return 0;
  let n = 0;
  quiet++;
  try {
    for (const store of MIRRORED) {
      const idx = await loadIndex(store);
      const keys = Object.keys(idx);
      for (let i = 0; i < keys.length; i += 25) {
        const part: [string, unknown][] = [];
        for (const key of keys.slice(i, i + 25)) {
          const e = idx[key];
          const path = `${ROOT}/${store}/${e.f}`;
          try {
            if (e.t === 'b') part.push([key, await readBlob(path, e.m)]);
            else {
              const text = await readText(path);
              if (text != null) part.push([key, await settle(decode(JSON.parse(text)))]);
            }
          } catch (err) { console.warn('vault restore', store, key, err); }
        }
        if (part.length) await db.batch([store], (tx) => { for (const [k, v] of part) tx.objectStore(store).put(v, k); });
        n += part.length;
      }
    }
  } finally { quiet--; }
  return n;
}
