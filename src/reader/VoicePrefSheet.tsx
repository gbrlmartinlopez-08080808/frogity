import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { NEURAL_PREFIX, NEURAL_VOICES, TIER_INFO, VOICE_LANGS, neuralRemove, neuralStored, neuralSupported, sampleUrl, type NeuralVoice } from '../lib/neural';
import { setVoicePref } from '../lib/voices';
import { useStore } from '../lib/store';
import { isNative, tap } from '../lib/native';
import { listVoices, openVoiceInstall, speak, stopSpeaking, type Voice } from '../lib/tts';
import { useRunningJobs } from '../lib/scan';
import { Icon } from '../ui/Icon';
import { Sheet, toast } from '../ui/kit';

const langName = (code: string) => VOICE_LANGS.find((l) => l.code === code)?.label ?? code;
/** what a phone voice says when ▶ is tapped */
const SAMPLE: Record<string, string> = {
  en: 'This is how your books will sound.',
  es: 'Así sonarán tus libros.',
  fr: 'Voici comment vos livres vont sonner.',
};
/** a phone voice's name without the engine's codes ("en-us-x-iol-local" → "Voice IOL") */
const phoneName = (v: Voice) => {
  const m = v.name.match(/^[a-z]{2,3}[-_][a-z]{2}-x-([a-z]{3})-(local|network)$/i);
  if (m) return `${tr('Voice')} ${m[1].toUpperCase()}${m[2] === 'network' ? ' · online' : ''}`;
  return v.name.replace(/^(Google|Microsoft)\s*/, '').replace(/\s+(Desktop|Mobile)\b.*$/i, '');
};

/**
 * The voice that reads every book in a language (English, Spanish and French): one of the natural voices, which download once
 * and run on the phone, or one of the phone's own voices. Whatever is chosen is kept. A natural voice that cannot start is
 * stood in for by the phone's own voice, for that listen only (and the reader is told).
 *
 * Asked once per language the first time a book in it is listened to (`first`); open from the Listen card's Voice button and
 * from Settings.
 */
export function VoicePrefSheet({ open, onClose, lang, first = false, onChosen, current }: { open: boolean; onClose: () => void; lang: string; first?: boolean; onChosen?: (voice: string) => void; current?: string }) {
  const prefs = useStore((x) => x.settings.voiceByLang) ?? {};
  const [code, setCode] = useState(VOICE_LANGS.some((l) => l.code === lang) ? lang : 'en');
  const [playing, setPlaying] = useState<string | null>(null);
  const [phone, setPhone] = useState<Voice[]>([]);
  const [stored, setStored] = useState<string[]>([]);
  const jobs = useRunningJobs();
  const audio = useRef<HTMLAudioElement | null>(null);
  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    if (playing && !playing.startsWith('n:')) void stopSpeaking();
    setPlaying(null);
  };
  useEffect(() => {
    if (open) {
      setCode(VOICE_LANGS.some((l) => l.code === lang) ? lang : 'en');
      void listVoices().then(setPhone);
      void neuralStored().then(setStored);
    } else stop();
  }, [open, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a voice finished downloading while the sheet is open
  useEffect(() => {
    const got = () => void neuralStored().then(setStored);
    window.addEventListener('frogity:voice', got);
    return () => window.removeEventListener('frogity:voice', got);
  }, []);

  const sampleNatural = (v: NeuralVoice) => {
    if (playing === 'n:' + v.id) return stop();
    stop();
    const a = new Audio(sampleUrl(v.id));
    audio.current = a;
    setPlaying('n:' + v.id);
    a.onended = () => setPlaying(null);
    a.onerror = () => {
      setPlaying(null);
      toast(tr('Samples need an internet connection'));
    };
    a.play().catch(() => setPlaying(null));
  };
  const samplePhone = async (v: Voice) => {
    if (playing === 'p:' + v.id) return stop();
    stop();
    setPlaying('p:' + v.id);
    await speak(SAMPLE[code] ?? SAMPLE.en, { rate: 1, pitch: 1, voice: v.id, lang: v.lang });
    setPlaying((p) => (p === 'p:' + v.id ? null : p));
  };

  const choose = async (voice: string) => {
    tap('select');
    stop();
    await setVoicePref(code, voice, first);
    const nv = NEURAL_VOICES.find((v) => NEURAL_PREFIX + v.id === voice);
    const have = nv && stored.includes(nv.id);
    toast(
      nv
        ? `${nv.label} ${tr('will read your books in')} ${langName(code)}${have ? '' : ` · ${tr('getting it ready in the background')}`}`
        : `${tr('The phone’s voice will read your books in')} ${langName(code)}`,
    );
    onChosen?.(voice);
    if (first) onClose();
  };

  const chosen = prefs[code];
  const natural = neuralSupported() ? NEURAL_VOICES.filter((v) => v.lang.slice(0, 2) === code).sort((a, b) => Number(!!b.rec) - Number(!!a.rec) || Number(a.tier === 'hd') - Number(b.tier === 'hd')) : [];
  const mine = phone.filter((v) => v.lang.toLowerCase().startsWith(code)).sort((a, b) => b.score - a.score).slice(0, 14);
  const name = langName(code);
  const reading = current ?? chosen;
  const tick = (id: string) => (reading ? reading === id : chosen === id);
  return (
    <Sheet open={open} onClose={onClose} title={first ? `${tr('A voice for books in')} ${name}` : tr('Voice for each language')}>
      <div className="sheet-body vpref">
        {!first && (
          <div className="lang-chips" role="radiogroup" aria-label={tr('Reading language')}>
            {VOICE_LANGS.map((l) => (
              <button key={l.code} type="button" role="radio" aria-checked={code === l.code} className={code === l.code ? 'on' : ''} onClick={() => (stop(), setCode(l.code))}>
                {l.label}
              </button>
            ))}
          </div>
        )}
        <p className="vpref-why">
          {tr('Choose the voice that reads every book in')} <b>{name}</b>. {tr('Natural voices download once and run on your phone, offline. If one cannot start, the phone’s own voice reads instead and you are told.')}
        </p>

        {natural.length > 0 && (
          <>
            <div className="vpref-h mono">{tr('natural voices')}</div>
            <div className="actions">
              {natural.map((v) => {
                const id = NEURAL_PREFIX + v.id;
                const job = jobs.find((j) => j.id === 'voice:' + v.id || (j.id === 'voice' && j.title.endsWith(v.label)));
                const have = stored.includes(v.id);
                return (
                  <div key={v.id} className="voice-row">
                    <button className="vplay" aria-label={`${tr('Hear')} ${v.label}`} onClick={() => sampleNatural(v)}>
                      <Icon name={playing === 'n:' + v.id ? 'pause' : 'play'} size={16} />
                    </button>
                    <button className={`action${tick(id) ? ' on' : ''}`} onClick={() => void choose(id)} aria-pressed={tick(id)}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block' }}>
                          {v.label}
                          {v.rec && <b className="vtag">{tr('for you')}</b>}
                        </span>
                        <small className="muted mono" style={{ fontSize: 10.5 }}>
                          {v.note} · {TIER_INFO[v.tier].label} · {job ? `${tr('downloading')} ${Math.round((job.progress ?? 0) * 100)}%` : have ? tr('on this phone') : `${v.mb} MB`}
                        </small>
                      </span>
                      {tick(id) && <Icon name="check" />}
                    </button>
                    {have && !tick(id) && (
                      <button
                        className="chip"
                        aria-label={`${tr('Remove')} ${v.label}`}
                        onClick={async () => {
                          await neuralRemove(v.id).catch(() => {});
                          setStored(await neuralStored());
                        }}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="vpref-h mono">{tr('this phone’s voices')}</div>
        <div className="actions">
          <div className="voice-row">
            <span className="vplay" aria-hidden>
              <Icon name="voice" size={16} />
            </span>
            <button className={`action${tick('phone') ? ' on' : ''}`} onClick={() => void choose('phone')} aria-pressed={tick('phone')}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block' }}>{tr('Automatic')}</span>
                <small className="muted mono" style={{ fontSize: 10.5 }}>
                  {tr('the phone’s best voice for')} {name} · {tr('instant')}
                </small>
              </span>
              {tick('phone') && <Icon name="check" />}
            </button>
          </div>
          {mine.map((v) => (
            <div key={v.id} className="voice-row">
              <button className="vplay" aria-label={`${tr('Hear')} ${phoneName(v)}`} onClick={() => void samplePhone(v)}>
                <Icon name={playing === 'p:' + v.id ? 'pause' : 'play'} size={16} />
              </button>
              <button className={`action${tick(v.id) ? ' on' : ''}`} onClick={() => void choose(v.id)} aria-pressed={tick(v.id)}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{phoneName(v)}</span>
                  <small className="muted mono" style={{ fontSize: 10.5 }}>
                    {v.lang}
                    {v.natural ? ` · ${tr('natural')}` : ''}
                  </small>
                </span>
                {tick(v.id) && <Icon name="check" />}
              </button>
            </div>
          ))}
          {!mine.length && phone.length > 0 && <p className="muted mono" style={{ fontSize: 11.5, margin: '4px 0' }}>{tr('This phone has no voice of its own in this language yet.')}</p>}
        </div>
        {isNative && (
          <button className="pill ghost sm" style={{ marginTop: 10 }} onClick={() => openVoiceInstall()}>
            {tr('Get more voices from Android')}
          </button>
        )}
        {first && (
          <button className="pill ghost" style={{ marginTop: 12, width: '100%' }} onClick={onClose}>
            {tr('Decide later')}
          </button>
        )}
      </div>
    </Sheet>
  );
}
