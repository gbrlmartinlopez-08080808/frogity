import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { change, fmtPrice, markets, type Quote } from '../lib/markets';
import { Spark } from './Economy';
import { PixelLoader } from '../ui/kit';
import { Flag } from '../ui/WikiIcon';
import { tap } from '../lib/native';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString();
};

/** one line of the markets: name, last price, the day's move; tapped, its last three months */
function Row({ q, open, onOpen }: { q: Quote; open: boolean; onOpen: () => void }) {
  const ch = change(q);
  const up = ch >= 0;
  const price = q.kind === 'index' ? q.last.toLocaleString(undefined, { maximumFractionDigits: q.last >= 1000 ? 0 : 2 }) : fmtPrice(q.last, q.cur);
  return (
    <div className={`mk-row${open ? ' open' : ''}`}>
      <button className="mk-line" onClick={() => (tap('select'), onOpen())} aria-expanded={open}>
        <span className="mk-flag">{q.cc === 'world' ? <i className="mk-globe" aria-hidden>◎</i> : q.cc === 'eu' ? <Flag cc="eu" size={18} /> : <Flag cc={q.cc} size={18} />}</span>
        <span className="mk-name">
          <b>{q.name}</b>
          {q.note && <small className="mono">{tr(q.note)}</small>}
        </span>
        <span className="mk-num">
          <b className="mono">{price}</b>
          <small className={`mono ${up ? 'up' : 'down'}`}>
            {up ? '▲' : '▼'} {Math.abs(ch).toFixed(2)}%
          </small>
        </span>
      </button>
      {open && q.series.length > 1 && (
        <Spark
          pts={q.series.map((p) => ({ label: new Date(p.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), v: p.v }))}
          fmt={(v) => (q.kind === 'index' ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : fmtPrice(v, q.cur))}
          height={70}
          sub={tr('last 3 months')}
        />
      )}
    </div>
  );
}

/**
 * The markets: the main stock indices (your country's first), the biggest companies (your country's first), and gold, oil and
 * bitcoin. Prices at the last close, fetched once a day when there is a connection.
 */
export function Markets({ home }: { home: string }) {
  const [data, setData] = useState<{ at: number; quotes: Quote[]; offline: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setErr('');
    markets(again > 0).then(
      (r) => live && setData(r),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [again]);
  if (err && !data)
    return (
      <div className="wd-load">
        <p className="wd-empty mono">{tr('market prices need a connection the first time')}</p>
        <button className="wd-more" onClick={() => setAgain((x) => x + 1)}>{tr('Try again')}</button>
      </div>
    );
  if (!data) return <PixelLoader size={4} gap={2} label="markets" />;
  const mineFirst = (a: Quote, b: Quote) => Number(b.cc === home) - Number(a.cc === home);
  const idx = data.quotes.filter((q) => q.kind === 'index').sort(mineFirst);
  const cos = data.quotes.filter((q) => q.kind === 'company').sort(mineFirst);
  const raw = data.quotes.filter((q) => q.kind === 'commodity');
  const rows = (list: Quote[]) => list.map((q) => <Row key={q.sym} q={q} open={open === q.sym} onOpen={() => setOpen(open === q.sym ? null : q.sym)} />);
  return (
    <div className="mk">
      <p className="mk-when mono">
        {data.offline ? tr('offline · prices from ') : tr('prices at the last close · updated ')}
        {ago(data.at)}
      </p>
      <section className="wblock">
        <h4 className="mono">{tr('Stock markets')}</h4>
        <div className="mk-list">{rows(all ? idx : idx.slice(0, 8))}</div>
      </section>
      <section className="wblock">
        <h4 className="mono">{tr('The biggest companies')}</h4>
        <div className="mk-list">{rows(all ? cos : cos.slice(0, 10))}</div>
      </section>
      {!all && (
        <button className="wd-more" onClick={() => (tap('select'), setAll(true))}>
          {tr('Show all markets and companies')}
        </button>
      )}
      {!!raw.length && (
        <section className="wblock">
          <h4 className="mono">{tr('Gold, oil and bitcoin')}</h4>
          <div className="mk-list">{rows(raw)}</div>
        </section>
      )}
      <p className="wd-src mono">{tr('prices: Yahoo Finance, delayed · not investment advice')}</p>
    </div>
  );
}
