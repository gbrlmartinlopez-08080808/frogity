import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { NEURAL_PREFIX, NEURAL_VOICES, TIER_INFO, VOICE_LANGS, sampleUrl, type NeuralVoice } from '../lib/neural';
import { setVoicePref } from '../lib/voices';
import { useStore } from '../lib/store';
import { tap } from '../lib/native';
import { Icon } from '../ui/Icon';
import { Sheet, toast } from '../ui/kit';

const langName = (code: string) => VOICE_LANGS.find((l) => l.code === code)?.label ?? code;

/**
 * The voice for each reading language. Asked once per language, the first time a book in it is listened to (`first`), and
 * open to change in Settings. The chosen natural voice downloads in the background and is loaded whenever a book in that
 * language opens, so Listen starts in it without waiting; the phone's own voice reads until then, or if it cannot run.
 */
export function VoicePrefSheet({ open, onClose, lang, first = false, onChosen }: { open: boolean; onClose: () => void; lang: string; first?: boolean; onChosen?: (voice: string) => void }) {
  // asked from a book: the voice is loaded for it at once. From Settings it only downloads, and loads when a book in its language opens.
  const prefs = useStore((x) => x.settings.voiceByLang) ?? {};
  const [code, setCode] = useState(lang);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  };
  useEffect(() => {
    if (open) setCode(lang);
    else stop();
  }, [open, lang]);
  useEffect(() => stop, []);

  const sample = (v: NeuralVoice) => {
    if (playing === v.id) return stop();
    stop();
    const a = new Audio(sampleUrl(v.id));
    audio.current = a;
    setPlaying(v.id);
    a.onended = () => setPlaying(null);
    a.onerror = () => {
      setPlaying(null);
      toast(tr('Samples need an internet connection'));
    };
    a.play().catch(() => setPlaying(null));
  };

  const choose = async (voice: string) => {
    tap('select');
    stop();
    await setVoicePref(code, voice, first);
    const nv = NEURAL_VOICES.find((v) => NEURAL_PREFIX + v.id === voice);
    toast(nv ? `${nv.label} ${tr('will read your books in')} ${langName(code)} · ${tr('getting it ready in the background')}` : `${tr('The phone’s voice will read your books in')} ${langName(code)}`);
    onChosen?.(voice);
    if (first) onClose();
  };

  const chosen = prefs[code];
  const list = NEURAL_VOICES.filter((v) => v.lang.slice(0, 2) === code).sort((a, b) => Number(!!b.rec) - Number(!!a.rec));
  const name = langName(code);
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
          {tr('Choose the voice that reads every book in')} <b>{name}</b>. {tr('A natural voice downloads once and is loaded in the background whenever a book in this language is open, so Listen starts in it right away. Until it is ready, or if it cannot run on this phone, the phone’s own voice reads.')}
        </p>
        <div className="actions">
          {list.map((v) => {
            const id = NEURAL_PREFIX + v.id;
            return (
              <div key={v.id} className="voice-row">
                <button className="vplay" aria-label={`${tr('Hear')} ${v.label}`} onClick={() => sample(v)}>
                  <Icon name={playing === v.id ? 'pause' : 'play'} size={16} />
                </button>
                <button className={`action${chosen === id ? ' on' : ''}`} onClick={() => void choose(id)} aria-pressed={chosen === id}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block' }}>
                      {v.label}
                      {v.rec && <b className="vtag">{tr('for you')}</b>}
                    </span>
                    <small className="muted mono" style={{ fontSize: 10.5 }}>
                      {v.note} · {TIER_INFO[v.tier].label} · {v.mb} MB
                    </small>
                  </span>
                  {chosen === id && <Icon name="check" />}
                </button>
              </div>
            );
          })}
          <div className="voice-row">
            <span className="vplay" aria-hidden>
              <Icon name="voice" size={16} />
            </span>
            <button className={`action${chosen === 'phone' ? ' on' : ''}`} onClick={() => void choose('phone')} aria-pressed={chosen === 'phone'}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block' }}>{tr('The phone’s own voice')}</span>
                <small className="muted mono" style={{ fontSize: 10.5 }}>
                  {tr('instant · no download')}
                </small>
              </span>
              {chosen === 'phone' && <Icon name="check" />}
            </button>
          </div>
        </div>
        {first && (
          <button className="pill ghost" style={{ marginTop: 12, width: '100%' }} onClick={onClose}>
            {tr('Decide later')}
          </button>
        )}
      </div>
    </Sheet>
  );
}
