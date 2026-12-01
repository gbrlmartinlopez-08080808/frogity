// The reading language, and the natural voices that go with it. Each language has its own voice, chosen once (asked the
// first time a book in that language is listened to, changeable in Settings). A natural voice is downloaded in the
// background and loaded as soon as a book in its language opens, so Listen starts in it straight away; until it is ready,
// or if it cannot run on the phone, the phone's own voice reads.
import { NEURAL_PREFIX, NEURAL_VOICES, VOICE_LANGS, neuralDownload, neuralDownloading, neuralId, neuralStored, neuralSupported, recommendedFor, isNeural, sharedEngine, type NeuralVoice } from './neural';
import { getState, updateSettings } from './store';
import { detectLanguage } from './tts';
import { reportJob } from './scan';
import * as db from './db';

export const LANGS: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'other', label: 'Another language' },
];

/** The language the phone is set to, as one of ours. */
export function detectLang(): string {
  const l = (navigator.languages?.[0] ?? navigator.language ?? 'en').slice(0, 2).toLowerCase();
  return LANGS.some((x) => x.code === l) ? l : 'other';
}

/** The natural voice for a language, with the accent of the phone's locale where there is a choice. */
export function naturalVoiceFor(lang: string): NeuralVoice | undefined {
  const loc = (navigator.languages?.[0] ?? navigator.language ?? '').toLowerCase();
  const pick = (id: string) => NEURAL_VOICES.find((v) => v.id === id);
  if (lang === 'en') return /^en-(gb|au|nz|ie|in|za)/.test(loc) ? pick('en_GB-alba-medium') : pick('en_US-hfc_female-medium');
  return recommendedFor(lang);
}

let busy = false;
/** a language asked for while another voice was downloading: it is fetched right after (never silently dropped) */
let next: { lang: string; opts: { force?: boolean } } | null = null;
/**
 * Downloads the natural voice for the language (if it isn't on the phone) and makes it the default, unless the reader
 * already chose a voice. Shows up as background work, with its progress. Safe to call again.
 */
export async function ensureNaturalVoice(lang = getState().settings.lang || detectLang(), opts: { force?: boolean } = {}): Promise<void> {
  if (!neuralSupported()) return;
  if (busy) {
    next = { lang, opts };
    return;
  }
  const v = naturalVoiceFor(lang);
  if (!v) return;
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData && !opts.force) return; // the phone is asked to save data: leave it to the reader
  busy = true;
  const jobId = 'voice';
  try {
    await db.put('kv', 'voice:auto', 'pending');
    // the voice for the reading language first (it becomes the default), then a general English one for the books in English
    const wanted = [v, ...(lang !== 'en' && lang !== 'other' ? [naturalVoiceFor('en')] : [])].filter((x): x is NeuralVoice => !!x);
    for (const w of wanted) {
      if ((await neuralStored()).includes(w.id)) continue;
      reportJob(jobId, `Reading voice · ${w.label}`, 'voice', 0, 100);
      await neuralDownload(w.id, (f) => reportJob(jobId, `Reading voice · ${w.label}`, 'voice', Math.round(f * 100), 100));
      if (w === v) {
        if (!getState().settings.voiceByLang?.[lang]) await setVoicePref(lang, NEURAL_PREFIX + v.id, false);
        const cur = getState().settings.ttsVoice;
        // make it the default unless the reader picked something else on purpose
        if (!cur || (isNeural(cur) && !NEURAL_VOICES.find((x) => NEURAL_PREFIX + x.id === cur)?.lang.startsWith(lang))) await updateSettings({ ttsVoice: NEURAL_PREFIX + v.id });
        window.dispatchEvent(new CustomEvent('frogity:voice', { detail: { id: v.id } }));
      }
    }
    const cur = getState().settings.ttsVoice;
    if (!cur) await updateSettings({ ttsVoice: NEURAL_PREFIX + v.id });
    await db.put('kv', 'voice:auto', 'done');
  } catch (e) {
    console.warn('voice download failed', e);
    await db.put('kv', 'voice:auto', 'failed');
  } finally {
    reportJob(jobId, '', 'voice', 1, 1, true);
    busy = false;
    const n = next;
    next = null;
    if (n && n.lang !== lang) void ensureNaturalVoice(n.lang, n.opts);
  }
}

export const LANG_CODES: Record<string, string> = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-PT' };

/** The language a book is read in: the one set for it in Listen, otherwise the one its text is written in. */
export function bookLang(docId: string, text: () => string): string {
  let forced: string | null = null;
  try {
    forced = localStorage.getItem('lang:' + docId);
  } catch {
    /* private mode */
  }
  return forced && forced !== 'auto' ? LANG_CODES[forced] ?? forced : detectLanguage(text()).lang;
}

/** Languages that have natural voices (the ones a preferred voice is asked for). */
export const hasNaturalVoices = (lang: string) => neuralSupported() && VOICE_LANGS.some((l) => l.code === lang);

/** The voice chosen for a language, if one was. */
export const voicePref = (lang: string): string | undefined => getState().settings.voiceByLang?.[lang];

/**
 * Remembers the voice for a language; a natural voice that is not on the phone yet starts downloading in the background.
 * `load` also loads it now (chosen for the book that is open); otherwise it is loaded when a book in its language opens.
 */
export async function setVoicePref(lang: string, voice: string, load = true) {
  await updateSettings({ voiceByLang: { ...getState().settings.voiceByLang, [lang]: voice } });
  if (isNeural(voice)) void prepareVoice(neuralId(voice), load);
}

/**
 * A natural voice made ready in the background: downloaded if needed (shown with the other background work), then loaded,
 * so the next Listen starts in it. Resolves true when the voice is loaded. Safe to call again while it is under way.
 */
export async function prepareVoice(id: string, load = true): Promise<boolean> {
  if (!neuralSupported()) return false;
  try {
    if (!(await neuralStored()).includes(id)) {
      const label = NEURAL_VOICES.find((v) => v.id === id)?.label ?? id;
      const jobId = 'voice:' + id;
      reportJob(jobId, `Reading voice · ${label}`, 'voice', 0, 100);
      try {
        await neuralDownload(id, (f) => reportJob(jobId, `Reading voice · ${label}`, 'voice', Math.round(f * 100), 100));
      } finally {
        reportJob(jobId, '', 'voice', 1, 1, true);
      }
      window.dispatchEvent(new CustomEvent('frogity:voice', { detail: { id } }));
    }
    if (!load) return true;
    await sharedEngine.init(id);
    window.dispatchEvent(new CustomEvent('frogity:voice-ready', { detail: { id } }));
    return true;
  } catch (e) {
    console.warn('voice not ready', e);
    return false;
  }
}

/** A book opened: its language's natural voice is loaded now (or its interrupted download carries on), ready for Listen. */
export function warmVoiceFor(lang: string) {
  const pref = voicePref(lang);
  if (!isNeural(pref) || !neuralSupported()) return;
  const id = neuralId(pref);
  if (sharedEngine.isReady(id) || neuralDownloading(id)) return;
  void prepareVoice(id);
}
