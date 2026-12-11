/**
 * What Frogity keeps on the phone, decided once.
 *
 * In the welcome the reader says which languages they read in; that sets the plan: the offline dictionary of each (and the
 * translations between it and their own language) and a natural voice for each language that has one (English, Spanish,
 * French). The plan downloads in the background after the welcome, one thing at a time, shown with the rest of the background
 * work. A book in a language outside the plan is noticed when it opens, and its dictionary and voice are offered there, before
 * any word is looked up — saying yes adds the language to the plan. Nothing else downloads by itself.
 */
import * as db from './db';
import { getState, updateSettings } from './store';
import { DICT_LANGS, LANG_NAME, basePacks, installPack, installedPacks, isDictLang, packIndex, packsForBook, userLang } from './dicts';
import { NEURAL_PREFIX, NEURAL_VOICES, VOICE_LANGS, isNeural, neuralId, neuralStored, neuralSupported } from './neural';
import { naturalVoiceFor, prepareVoice } from './voices';
import { reportJob } from './scan';

/** The languages a reader can say they read in (the ones with offline dictionaries). */
export const PLAN_LANGS = DICT_LANGS as readonly string[];
export const langLabel = (l: string) => LANG_NAME[l] ?? l;

export interface DlItem {
  kind: 'dict' | 'voice';
  /** the pack id (dictionaries) or the voice id (voices) */
  id: string;
  lang: string;
  label: string;
  mb: number;
  have: boolean;
}

const hasVoices = (l: string) => neuralSupported() && VOICE_LANGS.some((v) => v.code === l);

/** The natural voice that would be downloaded for a language: the one chosen for it, else the recommended one. */
function voiceFor(lang: string) {
  const pref = getState().settings.voiceByLang?.[lang];
  if (pref && !isNeural(pref)) return undefined; // the phone's own voice was chosen for it
  const id = pref ? neuralId(pref) : naturalVoiceFor(lang)?.id;
  return NEURAL_VOICES.find((v) => v.id === id);
}

/** Everything the plan for `langs` means: dictionaries (and translations to the reader's own language) and natural voices. */
export async function planItems(langs: string[], o: { dicts: boolean; voices: boolean }): Promise<DlItem[]> {
  const out: DlItem[] = [];
  if (o.dicts) {
    const [ins, idx] = await Promise.all([installedPacks(), packIndex().catch(() => [])]);
    const ids = new Set<string>(basePacks());
    for (const l of langs) for (const id of packsForBook(l)) ids.add(id);
    for (const id of ids) {
      const info = idx.find((p) => p.id === id);
      if (!info && idx.length) continue; // no such pack
      const [a, b] = id.split('_');
      out.push({ kind: 'dict', id, lang: a, label: b ? `${langLabel(a)} → ${langLabel(b)}` : langLabel(a), mb: (info?.bytes ?? 0) / 1e6, have: !!ins[id] });
    }
  }
  if (o.voices) {
    const stored = await neuralStored().catch(() => [] as string[]);
    let engine = stored.length ? 0 : 29; // the voice engine itself comes with the first voice
    for (const l of langs) {
      if (!hasVoices(l)) continue;
      const v = voiceFor(l);
      if (!v) continue;
      const have = stored.includes(v.id);
      out.push({ kind: 'voice', id: v.id, lang: l, label: v.label, mb: v.mb + (have ? 0 : engine), have });
      if (!have) engine = 0;
    }
  }
  return out;
}

/** The plan's languages: the ones chosen in the welcome; before that, English and the reader's own. */
export const readLangs = (): string[] => {
  const s = getState().settings;
  return s.readLangs?.length ? s.readLangs : [...new Set([userLang(), 'en'])];
};

const onCell = () => (navigator as unknown as { connection?: { type?: string; saveData?: boolean } }).connection?.type === 'cellular';

let running: Promise<void> | null = null;
/**
 * Downloads whatever in the plan is not on the phone yet, one at a time (dictionaries first: they are small). Voices wait for
 * Wi-Fi when the phone says it is on mobile data. A dictionary removed by hand in Settings is not fetched again. Safe to call
 * any number of times.
 */
export function runPlan(): Promise<void> {
  if (running) return running;
  running = (async () => {
    if (navigator.onLine === false) return;
    const s = getState().settings;
    const langs = readLangs();
    const dicts = s.dlDicts !== false;
    const voices = s.readLangs?.length ? s.dlVoices !== false : false; // before the welcome asked, voices are chosen in Listen
    const items = (await planItems(langs, { dicts, voices })).filter((x) => !x.have);
    const declined = (await db.get<string[]>('kv', 'dict:removed').catch(() => undefined)) ?? [];
    const packs = items.filter((x) => x.kind === 'dict' && !declined.includes(x.id));
    for (let k = 0; k < packs.length; k++) {
      reportJob('dicts', packs[k].label, 'dict', k, packs.length);
      await installPack(packs[k].id, (f) => reportJob('dicts', packs[k].label, 'dict', Math.round((k + f) * 100), packs.length * 100)).catch((e) => console.warn('dictionary download failed', packs[k].id, e));
    }
    if (packs.length) reportJob('dicts', '', 'dict', 1, 1, true);
    // only voices the reader chose (a language with no choice yet is asked about the first time a book in it is listened to)
    for (const v of items.filter((x) => x.kind === 'voice' && getState().settings.voiceByLang?.[x.lang])) {
      if (onCell()) break; // big: they wait for Wi-Fi (Listen still fetches a chosen voice when it is needed)
      await prepareVoice(v.id, false);
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Saves the plan chosen in the welcome (and starts it once the welcome is done). */
export async function setPlan(langs: string[], o: { dicts: boolean; voices: boolean }, pickVoices = true) {
  const s = getState().settings;
  const byLang = { ...s.voiceByLang };
  // (the welcome asks for each language's voice on its next step: nothing is chosen for the reader here)
  if (!pickVoices) return updateSettings({ readLangs: langs, dlDicts: o.dicts, dlVoices: o.voices, voiceByLang: byLang });
  // no natural voices: the phone's own voice reads those languages, and that is the choice (not asked again)
  if (!o.voices) for (const l of langs) if (hasVoices(l) && !byLang[l]) byLang[l] = 'phone';
  // natural voices: the recommended one reads each language from now on (until it is on the phone, the phone's voice stands in,
  // and says so); a voice can be changed in Listen or Settings
  else
    for (const l of langs) {
      const v = hasVoices(l) && !byLang[l] ? naturalVoiceFor(l) : undefined;
      if (v) byLang[l] = NEURAL_PREFIX + v.id;
    }
  await updateSettings({ readLangs: langs, dlDicts: o.dicts, dlVoices: o.voices, voiceByLang: byLang });
}

// ------------------------------------------------------------------ a book in a new language

const DECLINED = 'dl:declined';
/**
 * A book in a language outside the plan: what it would need (its dictionary, translations, a natural voice), or null when
 * nothing is missing, the language has nothing to offer, or the reader already said no for it.
 */
export async function offerFor(lang: string): Promise<{ lang: string; items: DlItem[] } | null> {
  if (!isDictLang(lang) || navigator.onLine === false) return null;
  const declined = (await db.get<string[]>('kv', DECLINED).catch(() => undefined)) ?? [];
  if (declined.includes(lang) || readLangs().includes(lang)) return null; // already in the plan (it downloads by itself)
  const s = getState().settings;
  const voices = s.dlVoices !== false && !(s.voiceByLang?.[lang] && !isNeural(s.voiceByLang[lang]));
  const items = (await planItems([lang], { dicts: s.dlDicts !== false, voices })).filter((x) => (!x.have || (x.kind === 'voice' && !s.voiceByLang?.[lang])) && (x.kind === 'voice' || x.lang === lang || x.id.startsWith(lang + '_')));
  return items.length ? { lang, items } : null;
}
export async function declineOffer(lang: string) {
  const declined = (await db.get<string[]>('kv', DECLINED).catch(() => undefined)) ?? [];
  if (!declined.includes(lang)) await db.put('kv', DECLINED, [...declined, lang]);
}
/**
 * Yes to a book's offer: its language joins the plan, and what was ticked downloads now. `chosen` is the voice picked for the
 * language (a natural voice, which downloads, or the phone's own).
 */
export async function acceptOffer(lang: string, items: DlItem[], chosen?: string) {
  const s = getState().settings;
  const langs = [...new Set([...readLangs(), lang])];
  const byLang = { ...s.voiceByLang };
  let voice = items.find((x) => x.kind === 'voice');
  if (chosen) {
    byLang[lang] = chosen;
    const nv = isNeural(chosen) ? NEURAL_VOICES.find((v) => NEURAL_PREFIX + v.id === chosen) : undefined;
    voice = nv ? { kind: 'voice', id: nv.id, lang, label: nv.label, mb: nv.mb, have: false } : undefined;
  }
  if (voice && !byLang[lang]) byLang[lang] = NEURAL_PREFIX + voice.id;
  if (!voice && hasVoices(lang) && !byLang[lang]) byLang[lang] = 'phone';
  await updateSettings({ readLangs: langs, voiceByLang: byLang });
  const packs = items.filter((x) => x.kind === 'dict');
  for (let k = 0; k < packs.length; k++) {
    reportJob('dicts', packs[k].label, 'dict', k * 100, packs.length * 100);
    await installPack(packs[k].id, (f) => reportJob('dicts', packs[k].label, 'dict', Math.round((k + f) * 100), packs.length * 100)).catch((e) => console.warn('dictionary download failed', packs[k].id, e));
  }
  if (packs.length) reportJob('dicts', '', 'dict', 1, 1, true);
  if (voice) await prepareVoice(voice.id, true);
}

export const totalMb = (items: DlItem[]) => Math.max(1, Math.round(items.filter((x) => !x.have).reduce((n, x) => n + x.mb, 0)));
