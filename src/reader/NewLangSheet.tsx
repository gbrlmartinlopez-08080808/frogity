import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { acceptOffer, declineOffer, langLabel, totalMb, type DlItem } from '../lib/downloads';
import { tap } from '../lib/native';
import { Sheet, Toggle, toast } from '../ui/kit';

/**
 * A book in a language that is not on the phone yet: its dictionary (with the words in the reader's own language) and a natural
 * voice are offered as soon as the book opens, before a word is looked up or Listen pressed. "Not for this language" is
 * remembered; the offer is not made again for it.
 */
export function NewLangSheet({ offer, onClose }: { offer: { lang: string; items: DlItem[] } | null; onClose: () => void }) {
  const [on, setOn] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (offer) setOn(Object.fromEntries(offer.items.map((x) => [x.kind + x.id, true])));
  }, [offer]);
  if (!offer) return null;
  const name = langLabel(offer.lang);
  const picked = offer.items.filter((x) => on[x.kind + x.id]);
  const dicts = offer.items.filter((x) => x.kind === 'dict');
  const voice = offer.items.find((x) => x.kind === 'voice');
  const get = async () => {
    tap('select');
    onClose();
    toast(`${tr('Getting')} ${name} ${tr('ready in the background')}`);
    await acceptOffer(offer.lang, picked).catch((e) => console.warn('language download failed', e));
  };
  return (
    <Sheet open onClose={onClose} title={`${tr('This book is in')} ${name}`}>
      <div className="sheet-body newlang">
        <p className="muted" style={{ marginTop: 0 }}>{tr('Keep what it needs on the phone, so words are explained and the book is read aloud well — offline.')}</p>
        {dicts.length > 0 && (
          <div className="newlang-row">
            <div className="grow">
              <b>{tr('Dictionary')}</b>
              <small className="mono">
                {dicts.map((d) => d.label).join(' · ')} · {totalMb(dicts)} MB
              </small>
            </div>
            <Toggle on={dicts.every((d) => on['dict' + d.id])} label="Dictionary" onChange={(v) => setOn((o) => ({ ...o, ...Object.fromEntries(dicts.map((d) => ['dict' + d.id, v])) }))} />
          </div>
        )}
        {voice && (
          <div className="newlang-row">
            <div className="grow">
              <b>
                {tr('Natural voice')} · {voice.label}
              </b>
              <small className="mono">
                {Math.round(voice.mb)} MB · {tr('otherwise the phone’s own voice reads')}
              </small>
            </div>
            <Toggle on={!!on['voice' + voice.id]} label="Natural voice" onChange={(v) => setOn((o) => ({ ...o, ['voice' + voice.id]: v }))} />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button className="pill" style={{ flex: 1 }} disabled={!picked.length} onClick={() => void get()}>
            {tr('Download')} {picked.length ? `· ${totalMb(picked)} MB` : ''}
          </button>
          <button className="pill ghost" style={{ flex: 1 }} onClick={onClose}>
            {tr('Not now')}
          </button>
        </div>
        <button
          className="ob-link mono newlang-never"
          onClick={() => {
            void declineOffer(offer.lang);
            onClose();
          }}
        >
          {tr('Don’t ask for')} {name}
        </button>
      </div>
    </Sheet>
  );
}
