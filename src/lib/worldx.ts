// World info, by country: the countries, the home country, public holidays, and the numbers behind each economy.
import { useEffect, useState } from 'react';
import type { WorldEvent } from './world';
import { FEED_URLS } from './config';
import * as db from './db';
import { isOn, isOver } from './world';

export interface Country {
  cc: string;
  name: string;
  iso3: string;
  cur: string;
}
/** the countries every list starts from, after the home country */
export const TOP: Country[] = [
  { cc: 'us', name: 'United States', iso3: 'USA', cur: 'USD' },
  { cc: 'fr', name: 'France', iso3: 'FRA', cur: 'EUR' },
  { cc: 'es', name: 'Spain', iso3: 'ESP', cur: 'EUR' },
  { cc: 'it', name: 'Italy', iso3: 'ITA', cur: 'EUR' },
  { cc: 'cn', name: 'China', iso3: 'CHN', cur: 'CNY' },
  { cc: 'de', name: 'Germany', iso3: 'DEU', cur: 'EUR' },
  { cc: 'se', name: 'Sweden', iso3: 'SWE', cur: 'SEK' },
];
const MORE: Country[] = [
  ['gb', 'United Kingdom', 'GBR', 'GBP'], ['ie', 'Ireland', 'IRL', 'EUR'], ['pt', 'Portugal', 'PRT', 'EUR'], ['nl', 'Netherlands', 'NLD', 'EUR'], ['be', 'Belgium', 'BEL', 'EUR'],
  ['ch', 'Switzerland', 'CHE', 'CHF'], ['at', 'Austria', 'AUT', 'EUR'], ['pl', 'Poland', 'POL', 'PLN'], ['no', 'Norway', 'NOR', 'NOK'], ['dk', 'Denmark', 'DNK', 'DKK'],
  ['fi', 'Finland', 'FIN', 'EUR'], ['gr', 'Greece', 'GRC', 'EUR'], ['tr', 'Türkiye', 'TUR', 'TRY'], ['ua', 'Ukraine', 'UKR', 'UAH'], ['ru', 'Russia', 'RUS', 'RUB'],
  ['ca', 'Canada', 'CAN', 'CAD'], ['mx', 'Mexico', 'MEX', 'MXN'], ['br', 'Brazil', 'BRA', 'BRL'], ['ar', 'Argentina', 'ARG', 'ARS'], ['cl', 'Chile', 'CHL', 'CLP'],
  ['co', 'Colombia', 'COL', 'COP'], ['pe', 'Peru', 'PER', 'PEN'], ['in', 'India', 'IND', 'INR'], ['jp', 'Japan', 'JPN', 'JPY'], ['kr', 'South Korea', 'KOR', 'KRW'],
  ['au', 'Australia', 'AUS', 'AUD'], ['nz', 'New Zealand', 'NZL', 'NZD'], ['za', 'South Africa', 'ZAF', 'ZAR'], ['ng', 'Nigeria', 'NGA', 'NGN'], ['eg', 'Egypt', 'EGY', 'EGP'],
  ['ke', 'Kenya', 'KEN', 'KES'], ['sa', 'Saudi Arabia', 'SAU', 'SAR'], ['ae', 'United Arab Emirates', 'ARE', 'AED'], ['il', 'Israel', 'ISR', 'ILS'], ['id', 'Indonesia', 'IDN', 'IDR'],
].map(([cc, name, iso3, cur]) => ({ cc, name, iso3, cur }));
export const COUNTRIES: Country[] = [...TOP, ...MORE];
export const country = (cc: string) => COUNTRIES.find((c) => c.cc === cc.toLowerCase());

const KEY = 'world:home';
const bus = new EventTarget();
/** Where the phone is, from its time zone (a phone set to English in Madrid is still in Spain). */
const TZ: [RegExp, string][] = [
  [/^(Europe\/Madrid|Atlantic\/Canary|Africa\/Ceuta)$/, 'es'], [/^Europe\/Paris$/, 'fr'], [/^Europe\/(Berlin|Busingen)$/, 'de'], [/^Europe\/(Rome|Vatican|San_Marino)$/, 'it'],
  [/^(Europe\/Lisbon|Atlantic\/(Azores|Madeira))$/, 'pt'], [/^Europe\/London$/, 'gb'], [/^Europe\/Dublin$/, 'ie'], [/^Europe\/Amsterdam$/, 'nl'], [/^Europe\/Brussels$/, 'be'],
  [/^Europe\/Zurich$/, 'ch'], [/^Europe\/Vienna$/, 'at'], [/^Europe\/Warsaw$/, 'pl'], [/^Europe\/Stockholm$/, 'se'], [/^Europe\/Oslo$/, 'no'], [/^Europe\/Copenhagen$/, 'dk'],
  [/^Europe\/Athens$/, 'gr'], [/^Europe\/(Istanbul)$/, 'tr'], [/^Europe\/Kiev|Europe\/Kyiv$/, 'ua'],
  [/^America\/(Mexico_City|Monterrey|Merida|Cancun|Tijuana|Chihuahua|Hermosillo|Mazatlan|Bahia_Banderas|Matamoros|Ojinaga)$/, 'mx'], [/^America\/Argentina\//, 'ar'], [/^America\/Buenos_Aires$/, 'ar'],
  [/^America\/Bogota$/, 'co'], [/^America\/(Santiago|Punta_Arenas)$/, 'cl'], [/^America\/Lima$/, 'pe'], [/^America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Manaus|Belem|Cuiaba|Porto_Velho|Campo_Grande|Maceio|Araguaina|Boa_Vista|Rio_Branco|Santarem|Noronha)$/, 'br'],
  [/^America\/Montevideo$/, 'uy'], [/^America\/Caracas$/, 've'], [/^America\/(Toronto|Vancouver|Montreal|Edmonton|Winnipeg|Halifax|St_Johns|Regina)$/, 'ca'],
  [/^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Indiana\/.*|Kentucky\/.*)|Pacific\/Honolulu)$/, 'us'],
  [/^Australia\//, 'au'], [/^Pacific\/Auckland$/, 'nz'], [/^Asia\/(Kolkata|Calcutta)$/, 'in'], [/^Asia\/Tokyo$/, 'jp'], [/^Asia\/Seoul$/, 'kr'], [/^Asia\/Shanghai$/, 'cn'],
  [/^Africa\/Johannesburg$/, 'za'], [/^Africa\/Lagos$/, 'ng'], [/^Africa\/Cairo$/, 'eg'], [/^Africa\/Nairobi$/, 'ke'], [/^Asia\/Riyadh$/, 'sa'], [/^Asia\/Dubai$/, 'ae'],
  [/^Asia\/(Jerusalem|Tel_Aviv)$/, 'il'], [/^Asia\/Jakarta$/, 'id'], [/^Asia\/Singapore$/, 'sg'], [/^Asia\/Hong_Kong$/, 'hk'],
];
function fromZone(): string | undefined {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
    const cc = TZ.find(([r]) => r.test(z))?.[1];
    return cc && country(cc) ? cc : undefined;
  } catch {
    return undefined;
  }
}
function guess(): string {
  const [lang, reg] = (navigator.language || 'en-US').split('-');
  const zone = fromZone();
  if (zone) return zone;
  const region = reg?.toLowerCase();
  if (region && country(region)) return region;
  // a language with no country attached: the country most of its readers live in
  const byLang: Record<string, string> = { es: 'es', fr: 'fr', de: 'de', it: 'it', pt: 'pt', nl: 'nl', pl: 'pl', sv: 'se' };
  return byLang[lang?.toLowerCase()] ?? 'us';
}
export const getHome = () => {
  try {
    return localStorage.getItem(KEY) || guess();
  } catch {
    return guess();
  }
};
export function setHome(cc: string) {
  try {
    localStorage.setItem(KEY, cc);
  } catch {
    /* private mode */
  }
  bus.dispatchEvent(new Event('home'));
}
export function useHome(): [string, (cc: string) => void] {
  const [h, setH] = useState(getHome());
  useEffect(() => {
    const f = () => setH(getHome());
    bus.addEventListener('home', f);
    return () => bus.removeEventListener('home', f);
  }, []);
  return [h, setHome];
}
/** the countries to show, in order: home first, then the usual ones (anyone can be left out, e.g. China has no elections) */
export function countryOrder(home: string, skip: string[] = []): Country[] {
  const h = country(home) ?? TOP[0];
  return [h, ...TOP.filter((c) => c.cc !== h.cc)].filter((c) => !skip.includes(c.cc));
}

export type Section = 'general' | 'politics' | 'economy' | 'markets' | 'sports' | 'events' | 'holidays';
export const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'politics', label: 'Politics' },
  { id: 'economy', label: 'Economy' },
  { id: 'markets', label: 'Markets' },
  { id: 'sports', label: 'Sports' },
  { id: 'events', label: 'Events' },
  { id: 'holidays', label: 'Holidays' },
];
export function sectionOf(e: WorldEvent): Section {
  if (e.sec) return e.sec as Section;
  if (e.k === 'election') return 'politics';
  if (e.k === 'economy') return 'economy';
  if (e.k === 'sport') return 'sports';
  if (e.k === 'culture') return 'events';
  return 'events';
}
/** does an event concern a country? Events with no country belong to everybody. */
export const concerns = (e: WorldEvent, cc: string) => !e.cc?.length || e.cc.includes(cc);
const DAY = 864e5;
const at = (s: string) => new Date(`${s}T12:00:00`).getTime();
export const endedDaysAgo = (e: WorldEvent) => Math.round((Date.now() - at(e.b ?? e.a)) / DAY);
/** what is on or coming, plus what ended in the last two months (an election just held is still news) */
export const relevant = (e: WorldEvent) => !isOver(e) || endedDaysAgo(e) <= 60;
export const isRecent = (e: WorldEvent) => isOver(e) && !isOn(e);

// ------------------------------------------------------------------ public holidays (Nager.Date)
export interface Holiday {
  date: string;
  name: string;
  local: string;
  global: boolean;
  types: string[];
}
const mem = new Map<string, unknown>();
async function json<T>(url: string, ttl = 6 * 3600e3): Promise<T> {
  const hit = mem.get(url) as { at: number; v: T } | undefined;
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const v = (await r.json()) as T;
  mem.set(url, { at: Date.now(), v });
  return v;
}
type Raw = { date: string; name: string; localName: string; global: boolean; types: string[] };
const toHoliday = (h: Raw): Holiday => ({ date: h.date, name: h.name, local: h.localName, global: h.global, types: h.types });

/** every public holiday of a country in a year. Several sources are tried (the file saved beside the daily feed, Nager.Date, OpenHolidays),
 *  the first answer wins, and every good answer is kept on the phone: so holidays that have been seen once are there without a connection. */
const yearFlying = new Map<string, Promise<Holiday[]>>();
export function holidaysYear(cc: string, year: number): Promise<Holiday[]> {
  const key = `${cc}:${year}`;
  const going = yearFlying.get(key);
  if (going) return going;
  const p = (async () => {
    const saved = await db.get<{ at: number; v: Holiday[] }>('kv', `hol:${key}`).catch(() => undefined);
    // a copy less than two weeks old is enough (holidays are fixed far ahead)
    if (saved?.v?.length && Date.now() - saved.at < 14 * 864e5) return saved.v;
    const fromFeed = async (): Promise<Holiday[]> => {
      const got = await Promise.any(
        FEED_URLS.map(async (u) => {
          const r = await fetch(u.replace('daily.json', 'holidays.json'), { signal: AbortSignal.timeout(8000) });
          if (!r.ok) throw new Error(String(r.status));
          return (await r.json()) as { data: Record<string, Record<string, Holiday[]>> };
        }),
      );
      const rows = got.data?.[cc]?.[year];
      if (!rows?.length) throw new Error('not in the feed');
      return rows;
    };
    const fromNager = async (): Promise<Holiday[]> => {
      let last: unknown;
      for (let i = 0; i < 2; i++) {
        try {
          const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${cc.toUpperCase()}`, { signal: AbortSignal.timeout(10000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const rows = ((await r.json()) as Raw[]).map(toHoliday);
          if (!rows.length) throw new Error('empty');
          return rows;
        } catch (e) {
          last = e;
          await new Promise((res) => setTimeout(res, 600));
        }
      }
      throw last;
    };
    const fromOpen = async (): Promise<Holiday[]> => {
      const r = await fetch(`https://openholidaysapi.org/PublicHolidays?countryIsoCode=${cc.toUpperCase()}&languageIsoCode=EN&validFrom=${year}-01-01&validTo=${year}-12-31`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = ((await r.json()) as { startDate: string; name?: { text: string }[]; nationwide?: boolean; type?: string }[]).map((h) => ({ date: h.startDate, name: h.name?.[0]?.text ?? '', local: h.name?.[0]?.text ?? '', global: !!h.nationwide, types: [h.type ?? 'Public'] }));
      if (!rows.length) throw new Error('empty');
      return rows;
    };
    try {
      // the feed file and Nager.Date are asked together (whichever answers first), OpenHolidays after both
      const rows = await Promise.any([fromFeed(), fromNager()]).catch(() => fromOpen());
      db.put('kv', `hol:${key}`, { at: Date.now(), v: rows }).catch(() => {});
      return rows;
    } catch (e) {
      if (saved?.v?.length) return saved.v; // an old copy is better than none
      throw e;
    }
  })();
  yearFlying.set(key, p);
  p.then(
    () => yearFlying.delete(key),
    () => yearFlying.delete(key),
  );
  return p;
}
/** the next public holidays of a country (this year, then next) */
export async function holidays(cc: string): Promise<Holiday[]> {
  const y = new Date().getFullYear();
  const today = new Date().toISOString().slice(0, 10);
  const rows = await Promise.allSettled([holidaysYear(cc, y), holidaysYear(cc, y + 1)]);
  const ok = rows.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!ok.length) throw new Error('no holidays');
  return ok.filter((h) => h.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 14);
}

// ------------------------------------------------------------------ the numbers behind an economy (World Bank) and exchange rates
export const INDICATORS = [
  { id: 'NY.GDP.MKTP.CD', label: 'Economy size', unit: 'US$', fmt: (v: number) => `$${(v / 1e12).toFixed(v > 1e12 ? 1 : 2)} trillion`, short: (v: number) => `${(v / 1e12).toFixed(1)}T` },
  { id: 'NY.GDP.MKTP.KD.ZG', label: 'Growth', unit: '%', fmt: (v: number) => `${v.toFixed(1)}%`, short: (v: number) => `${v.toFixed(1)}%` },
  { id: 'FP.CPI.TOTL.ZG', label: 'Inflation', unit: '%', fmt: (v: number) => `${v.toFixed(1)}%`, short: (v: number) => `${v.toFixed(1)}%` },
  { id: 'SL.UEM.TOTL.ZS', label: 'Unemployment', unit: '%', fmt: (v: number) => `${v.toFixed(1)}%`, short: (v: number) => `${v.toFixed(1)}%` },
  { id: 'SP.POP.TOTL', label: 'Population', unit: '', fmt: (v: number) => `${(v / 1e6).toFixed(v > 1e8 ? 0 : 1)} million`, short: (v: number) => `${(v / 1e6).toFixed(0)}M` },
] as const;
export interface Series {
  year: number;
  v: number;
}
/** every indicator for the given countries, years oldest first: the file saved beside the daily feed, then the World Bank itself */
export async function economy(iso3: string[]): Promise<Record<string, Record<string, Series[]>>> {
  const fromFile = async () => {
    const net = FEED_URLS.map((u) => u.replace('daily.json', 'economy.json'));
    const got = await Promise.any(net.map(async (u) => {
      const r = await fetch(u, { signal: AbortSignal.timeout(7000) });
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })).catch(() => null);
    for (const u of ['./feed/economy.json']) {
      const r = got ? null : await fetch(u).catch(() => null);
      const j = got ?? (r?.ok ? await r.json().catch(() => null) : null);
      if (j?.data) {
        const out: Record<string, Record<string, Series[]>> = {};
        for (const [c, inds] of Object.entries(j.data as Record<string, Record<string, [number, number][]>>)) for (const [id, ser] of Object.entries(inds)) (out[c] ??= {})[id] = ser.map(([year, v]) => ({ year, v }));
        return out;
      }
    }
    return null;
  };
  const live = async () => {
    const out: Record<string, Record<string, Series[]>> = {};
    const y = new Date().getFullYear();
    await Promise.all(
      INDICATORS.map(async (ind) => {
        const rows = await json<[unknown, { countryiso3code: string; date: string; value: number | null }[]] | null>(`https://api.worldbank.org/v2/country/${iso3.join(';')}/indicator/${ind.id}?format=json&per_page=1000&date=${y - 12}:${y}`, 24 * 3600e3);
        for (const r of rows?.[1] ?? []) {
          if (r.value === null) continue;
          ((out[r.countryiso3code] ??= {})[ind.id] ??= []).push({ year: Number(r.date), v: r.value });
        }
      }),
    );
    for (const c of Object.values(out)) for (const k of Object.keys(c)) c[k].sort((a, b) => a.year - b.year);
    return out;
  };
  // the saved file (refreshed a few times a day) answers at once; the World Bank is asked only if it is missing
  const saved = await fromFile();
  if (saved) return saved;
  return live();
}
export interface Fx {
  base: string;
  quote: string;
  now: number;
  series: { date: string; v: number }[];
}
export async function fx(base: string, quote: string, days = 90): Promise<Fx> {
  const end = new Date();
  const start = new Date(end.getTime() - days * DAY);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const j = await json<{ rates: Record<string, Record<string, number>> }>(`https://api.frankfurter.dev/v1/${d(start)}..${d(end)}?base=${base}&symbols=${quote}`, 3 * 3600e3);
  const series = Object.entries(j.rates).map(([date, r]) => ({ date, v: r[quote] })).sort((a, b) => a.date.localeCompare(b.date));
  return { base, quote, now: series[series.length - 1]?.v ?? 0, series };
}

// ------------------------------------------------------------------ small clean pictures for events that have no logo or flag
const EMOJI: [RegExp, string][] = [
  [/chinese new year|lunar new year/i, '🧧'], [/new year/i, '🎆'], [/christmas|noel|navidad/i, '🎄'], [/easter|pascua|ostern|pâques/i, '🐣'], [/good friday|holy|palm sunday|maundy|viernes santo/i, '✝️'],
  [/thanksgiving/i, '🦃'], [/halloween/i, '🎃'], [/diwali|holi\b/i, '🪔'], [/ramadan|eid|mawlid|islamic/i, '🌙'], [/epiphany|three kings|reyes/i, '👑'],
  [/labou?r|may day|workers|primero de mayo/i, '🛠️'], [/veterans|memorial|remembrance|armistice|victory|liberation/i, '🎖️'], [/independence|national day|republic day|constitution|flag day|fête nationale|hispanidad/i, '🎇'],
  [/assumption|ascension|pentecost|whit|corpus|all saints|immaculate|saint|st\.|epifan|reformation|advent|twelfth/i, '⛪'], [/mother|father|valentine/i, '💐'],
  [/election|vote|referendum|ballot|elecciones|presidential|parliament|senate|midterm/i, '🗳️'], [/cop\d|climate|environment/i, '🌍'], [/nobel/i, '🏅'], [/oscar|academy award|film festival|cannes|golden globe/i, '🎬'],
  [/g20|g7|summit|davos|forum|congress|assembly|nato|united nations|european council/i, '🏛️'], [/fed\b|federal reserve|central bank|ecb|riksbank|monetary|interest rate|economic work/i, '🏦'], [/meteor|shower/i, '☄️'], [/eclipse/i, '🌑'],
  [/formula|grand prix/i, '🏎️'], [/nba|basketball/i, '🏀'], [/nfl|super bowl|american football/i, '🏈'], [/baseball|mlb|world series/i, '⚾'], [/tennis|open\b|wimbledon|roland/i, '🎾'], [/rugby/i, '🏉'], [/cricket/i, '🏏'],
  [/olympic/i, '🥇'], [/tour de france|cycling|giro|vuelta/i, '🚴'], [/world cup|euro 20|champions league|premier league|la liga|clásico|clasico|serie a|bundesliga|football|soccer|cup final/i, '⚽'],
];
const KIND_EMOJI: Record<string, string> = { election: '🗳️', summit: '🏛️', sport: '🏆', economy: '📈', sky: '✨', culture: '🎉' };
export function emojiFor(text: string, kind?: string): string {
  for (const [re, e] of EMOJI) if (re.test(text)) return e;
  return (kind && KIND_EMOJI[kind]) || '📅';
}
