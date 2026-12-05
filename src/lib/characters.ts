/**
 * The characters of each book, kept on the phone: gathered from the book's text up to where the reader has got (never further),
 * so they can be shown in the book's ⋯ menu and on the book's page in Saved without opening the book. Also each book's name
 * colours: which characters' names are coloured in the text, and in which colour.
 */
import * as db from './db';
import type { CharEntry } from '../reader/character';

export type { CharEntry };
export interface BookChars {
  /** how far the reader had got when they were gathered (0–1) */
  reached: number;
  at: number;
  list: CharEntry[];
}

export const CHARS_EVENT = 'frogity:chars';
const key = (docId: string) => `chars:${docId}`;
export const savedChars = (docId: string) => db.get<BookChars>('kv', key(docId)).catch(() => undefined);

let worker: Worker | null = null;
let seq = 0;
/** Gathers (or refreshes) the book's characters up to `reached`; a list gathered at least that far is used as it is. */
export async function gatherChars(docId: string, text: string, reached: number, force = false): Promise<BookChars> {
  const old = await savedChars(docId);
  if (old && !force && old.reached >= reached - 0.02) return old;
  const upTo = Math.min(text.length, Math.round(text.length * Math.min(1, reached)) + 2500); // (and the page on screen)
  worker ??= new Worker(new URL('../reader/characters.worker.ts', import.meta.url), { type: 'module' });
  const my = ++seq;
  const list = await new Promise<CharEntry[]>((res, rej) => {
    const w = worker!;
    const on = (e: MessageEvent<{ ok: boolean; list?: CharEntry[]; error?: string }>) => {
      w.removeEventListener('message', on);
      if (e.data.ok) res(e.data.list ?? []);
      else rej(new Error(e.data.error));
    };
    w.addEventListener('message', on);
    w.postMessage({ text, upTo });
  });
  const out: BookChars = { reached: Math.max(reached, old?.reached ?? 0), at: Date.now(), list: my === seq || !old ? list : old.list };
  await db.put('kv', key(docId), out);
  window.dispatchEvent(new CustomEvent(CHARS_EVENT, { detail: { docId } }));
  return out;
}

// ------------------------------------------------------------------ name colours

export interface NameColours {
  /** every character's name is coloured (each in its own colour, unless one was picked for them) */
  all?: boolean;
  /** a colour picked for a character's name ('' = not coloured, even when all are) */
  by: Record<string, string>;
}
export const NAME_PALETTE = ['#e8590c', '#1c7ed6', '#2b8a3e', '#ae3ec9', '#e03131', '#b08900', '#0c8599', '#d6336c'];
const ckey = (docId: string) => `namecol:${docId}`;
export const nameColours = async (docId: string): Promise<NameColours> => (await db.get<NameColours>('kv', ckey(docId)).catch(() => undefined)) ?? { by: {} };
export async function setNameColours(docId: string, c: NameColours) {
  await db.put('kv', ckey(docId), c);
  window.dispatchEvent(new CustomEvent(CHARS_EVENT, { detail: { docId } }));
}
/** The colour a character's name is shown in, if any. */
export function colourFor(c: NameColours, list: CharEntry[], name: string): string | undefined {
  const own = c.by[name];
  if (own !== undefined) return own || undefined;
  if (!c.all) return undefined;
  const i = list.findIndex((x) => x.name === name);
  return i < 0 ? undefined : NAME_PALETTE[i % NAME_PALETTE.length];
}
