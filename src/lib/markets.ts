// Markets: the main stock indices, the biggest companies, and a few prices everyone watches (gold, oil, bitcoin), each with its
// last three months of daily closes. Read from the daily feed's markets.json when it is there; otherwise asked of Yahoo Finance's
// public chart service from the phone (the app's requests go through Android's own network stack, so no key is needed). Kept on
// the phone for the day: opened again offline, the last prices are shown with their date.
import * as db from './db';
import { FEED_URLS } from './config';
import LIST from './markets-list.json';

export type MarketKind = 'index' | 'company' | 'commodity';
export interface MarketDef {
  sym: string; // Yahoo symbol
  name: string;
  kind: MarketKind;
  cc: string; // country (lower-case ISO), or 'eu' / 'world'
  note?: string;
}
export interface Quote extends MarketDef {
  cur: string;
  last: number;
  prev: number;
  /** daily closes, oldest first (t: ms) */
  series: { t: number; v: number }[];
}

/** the list (shared with the daily feed's builder, scripts/build-markets.mjs) */
export const MARKETS: MarketDef[] = LIST as MarketDef[];

const KEY = 'markets';
const TTL = 6 * 3600e3;

interface Saved {
  at: number;
  quotes: Quote[];
}

/** a Yahoo chart answer → a quote (null when it holds no prices) */
export function parseChart(def: MarketDef, j: unknown): Quote | null {
  const r = (j as { chart?: { result?: { meta?: { currency?: string; regularMarketPrice?: number; chartPreviousClose?: number; previousClose?: number }; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[] } })?.chart?.result?.[0];
  if (!r) return null;
  const ts = r.timestamp ?? [];
  const cl = r.indicators?.quote?.[0]?.close ?? [];
  const series = ts.map((t, i) => ({ t: t * 1000, v: cl[i] as number })).filter((p) => typeof p.v === 'number' && isFinite(p.v));
  if (!series.length) return null;
  const last = r.meta?.regularMarketPrice ?? series[series.length - 1].v;
  // the change is against the close before the last one in the series (the day's move)
  const prev = series.length > 1 ? series[series.length - 2].v : r.meta?.previousClose ?? r.meta?.chartPreviousClose ?? last;
  return { ...def, cur: r.meta?.currency ?? '', last, prev, series };
}

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
async function live(): Promise<Quote[]> {
  const out: Quote[] = [];
  const queue = [...MARKETS];
  const one = async (def: MarketDef) => {
    for (const h of HOSTS) {
      try {
        const r = await fetch(`${h}/v8/finance/chart/${encodeURIComponent(def.sym)}?range=3mo&interval=1d`, { signal: AbortSignal.timeout(9000) });
        if (!r.ok) continue;
        const q = parseChart(def, await r.json());
        if (q) return void out.push(q);
      } catch {
        /* the next host */
      }
    }
  };
  // a few at a time
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) await one(d);
  }));
  const order = new Map(MARKETS.map((m, i) => [m.sym, i]));
  return out.sort((a, b) => (order.get(a.sym) ?? 0) - (order.get(b.sym) ?? 0));
}

/** the file the daily feed builds (when it is there) */
async function fromFeed(): Promise<Quote[] | null> {
  const urls = [...FEED_URLS.map((u) => u.replace('daily.json', 'markets.json')), './feed/markets.json'];
  for (const u of urls) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(7000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { built?: number; quotes?: Quote[] };
      // only a file from the last day: an old copy is no better than asking now
      if (j?.quotes?.length && Date.now() - (j.built ?? 0) < 30 * 3600e3) return j.quotes;
    } catch {
      /* the next one */
    }
  }
  return null;
}

/**
 * The markets, without making the reader wait more than once a day: what is saved (under six hours old, from today) is used
 * as it is; otherwise new prices are fetched, and if that fails the saved ones are shown with their age.
 */
export async function markets(force = false): Promise<{ at: number; quotes: Quote[]; offline: boolean }> {
  const saved = await db.get<Saved>('kv', KEY).catch(() => undefined);
  const sameDay = saved && new Date(saved.at).toDateString() === new Date().toDateString();
  if (saved && !force && sameDay && Date.now() - saved.at < TTL && saved.quotes.length) return { ...saved, offline: false };
  if (navigator.onLine !== false) {
    const quotes = (await fromFeed()) ?? (await live().catch(() => [] as Quote[]));
    if (quotes.length >= 5) {
      const fresh = { at: Date.now(), quotes };
      await db.put('kv', KEY, fresh).catch(() => {});
      return { ...fresh, offline: false };
    }
  }
  if (saved?.quotes.length) return { ...saved, offline: true };
  throw new Error('Market prices need a connection the first time.');
}

export const change = (q: Quote) => (q.prev ? ((q.last - q.prev) / q.prev) * 100 : 0);
export function fmtPrice(v: number, cur: string) {
  const d = v >= 1000 ? 0 : v >= 100 ? 1 : 2;
  const n = v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩', BRL: 'R$', CHF: 'CHF ', CAD: 'C$', AUD: 'A$', HKD: 'HK$', MXN: 'MX$', DKK: 'kr ', SAR: 'SAR ', TWD: 'NT$' };
  return cur === 'GBp' ? `${n}p` : `${sign[cur] ?? (cur ? cur + ' ' : '')}${n}`;
}
