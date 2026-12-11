import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { NEURAL_PREFIX, NEURAL_VOICES, VOICE_LANGS, neuralStored } from '../lib/neural';
import { setVoicePref } from '../lib/voices';
import { useStore } from '../lib/store';
import { isNative } from '../lib/native';
import { openVoiceInstall, stopSpeaking } from '../lib/tts';
import { Sheet, toast } from '../ui/kit';
import { VoiceChooser, VoiceHow } from '../ui/VoiceChooser';

const langName = (code: string) => VOICE_LANGS.find((l) => l.code === code)?.label ?? code;

/**
 * The voice that reads every book in a language: a woman's or a man's natural voice (many to choose from, each with a sample), which
 * downloads once and runs on the phone, or the phone's own voice. Whatever is chosen is kept. A natural voice that cannot start is
 * stood in for by the phone's own voice, for that listen only (and the reader is told).
 *
 * Asked once per language the first time a book in it is listened to (`first`); open from the Listen card's Voice button and
 * from Settings.
 */
export function VoicePrefSheet({ open, onClose, lang, first = false, onChosen, current }: { open: boolean; onClose: () => void; lang: string; first?: boolean; onChosen?: (voice: string) => void; current?: string }) {
  const prefs = useStore((x) => x.settings.voiceByLang) ?? {};
  const [code, setCode] = useState(VOICE_LANGS.some((l) => l.code === lang) ? lang : 'en');
  const [how, setHow] = useState(first);
  // the voice being looked at: nothing downloads until it is confirmed
  const [pending, setPending] = useState<string | undefined>();
  useEffect(() => {
    if (open) {
      setCode(VOICE_LANGS.some((l) => l.code === lang) ? lang : 'en');
      setHow(first);
      setPending(undefined);
    } else void stopSpeaking();
  }, [open, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (voice: string) => {
    await setVoicePref(code, voice, first);
    const nv = NEURAL_VOICES.find((v) => NEURAL_PREFIX + v.id === voice);
    const have = nv && (await neuralStored()).includes(nv.id);
    toast(
      nv
        ? `${nv.label} ${tr('will read your books in')} ${langName(code)}${have ? '' : ` · ${tr('getting it ready in the background')}`}`
        : `${tr('The phone’s voice will read your books in')} ${langName(code)}`,
    );
    onChosen?.(voice);
  };

  const name = langName(code);
  const was = (first ? undefined : current) ?? prefs[code];
  const shown = pending ?? was;
  const shownLabel = shown ? NEURAL_VOICES.find((v) => NEURAL_PREFIX + v.id === shown)?.label ?? tr('the phone’s voice') : '';
  return (
    <Sheet open={open} onClose={onClose} title={first ? `${tr('A voice for books in')} ${name}` : tr('Voice for each language')}>
      <div className="sheet-body vpref">
        {!first && (
          <div className="lang-chips" role="radiogroup" aria-label={tr('Reading language')}>
            {VOICE_LANGS.map((l) => (
              <button key={l.code} type="button" role="radio" aria-checked={code === l.code} className={code === l.code ? 'on' : ''} onClick={() => (setCode(l.code), setPending(undefined))}>
                {l.label}
              </button>
            ))}
          </div>
        )}
        <p className="vpref-why">
          {tr('Choose the voice that reads every book in')} <b>{name}</b>.{' '}
          <button className="linkish" onClick={() => setHow((h) => !h)} aria-expanded={how}>
            {how ? tr('Less') : tr('How voices work')}
          </button>
        </p>
        {how && <VoiceHow />}
        <VoiceChooser key={code} lang={code} value={shown} onChange={setPending} manage={!first} />
        {isNative && (
          <button className="pill ghost sm" style={{ marginTop: 10 }} onClick={() => openVoiceInstall()}>
            {tr('Get more voices from Android')}
          </button>
        )}
        <div className="vc-confirm">
          <button
            className="pill"
            disabled={!shown || shown === was}
            onClick={async () => {
              if (!shown) return;
              await choose(shown);
              setPending(undefined);
              onClose();
            }}
          >
            {shown && shown !== was ? `${tr('Use')} ${shownLabel}` : tr('Use this voice')}
          </button>
          <button className="pill ghost" onClick={onClose}>
            {first ? tr('Decide later') : tr('Close')}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
