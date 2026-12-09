import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { PixelLoader, Sheet, toast } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { tap } from '../lib/native';
import { useStore } from '../lib/store';
import type { DocMeta } from '../lib/types';
import type { Zim, ZimEntry, ZimInfo, ZimSource } from '../lib/formats/zim';

export type ZimFile = { name: string; blob?: Blob; source?: ZimSource };

interface Row {
  title: string;
  /** a link on the archive's main page, resolved when tapped */
  href?: string;
  entry?: ZimEntry;
}

const kindOf = (mime?: string) => (mime === 'application/epub+zip' ? 'epub' : mime === 'application/pdf' ? 'pdf' : '');

/**
 * A ZIM archive (Kiwix: Wikipedia, Wikisource, Gutenberg, …) opened in place. Nothing is copied: the archive is searched
 * straight from the file. On the shelf (`archive`), what is read from it is kept under it and its links lead on to other
 * articles; a file opened only for this visit (`file`) adds the picked article or book to the shelf.
 */
export function ZimSheet({ file, archive, onClose, onAdded }: { file?: ZimFile | null; archive?: DocMeta | null; onClose: () => void; onAdded: (m: DocMeta) => void }) {
  const docs = useStore((s) => s.docs);
  const read = archive ? docs.filter((d) => d.zim?.archive === archive.id).sort((a, b) => b.openedAt - a.openedAt).slice(0, 12) : [];
  const zim = useRef<Zim | null>(null);
  const main = useRef<ZimEntry | null>(null);
  const [info, setInfo] = useState<ZimInfo | null>(null);
  const [icon, setIcon] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [home, setHome] = useState<Row[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  const key = archive?.id ?? file;
  useEffect(() => {
    if (!file && !archive) return;
    let live = true;
    let url: string | null = null;
    setInfo(null), setErr(null), setHome([]), setQ(''), setHits(null), setNext(null);
    (async () => {
      const { Zim } = await import('../lib/formats/zim');
      const z = archive ? await (await import('../lib/zimImport')).openArchive(archive) : await Zim.open(file!.blob ?? file!.source!);
      const i = await z.info();
      if (!live) return;
      zim.current = z;
      if (i.icon) setIcon((url = URL.createObjectURL(i.icon)));
      setInfo({ ...i, title: i.title || archive?.name || file!.name.replace(/\.zim$/i, '').replace(/_/g, ' ') });
      // start from the archive's own front page: its links are what its makers chose to show first
      const m = await z.mainPage().catch(() => null);
      main.current = m;
      let rows: Row[] = [];
      if (m && /html/.test(m.mime)) {
        const page = new DOMParser().parseFromString(new TextDecoder().decode((await z.content(m)).bytes), 'text/html');
        // the page's own furniture (menus, "edit" links, footer boxes) is not what the archive offers
        const { CHROME } = await import('../lib/zimImport');
        page.querySelectorAll(CHROME.join(',') + ',header,.header,#header,.footer,#footer').forEach((n) => n.remove());
        const seen = new Set<string>([m.path]);
        for (const a of Array.from(page.querySelectorAll('a[href]'))) {
          const href = a.getAttribute('href') ?? '';
          const title = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (!title || title.length < 2 || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || /\.(css|js|png|jpe?g|svg|webp|gif)$/i.test(href)) continue;
          const key = href.split('#')[0];
          if (seen.has(key) || seen.has(key.replace(/^\.?\//, ''))) continue;
          seen.add(key);
          rows.push({ title: title.slice(0, 120), href });
          if (rows.length >= 120) break;
        }
      }
      if (rows.length < 4) {
        const b = await z.browse(0, 40);
        rows = b.items.map((e) => ({ title: e.title, entry: e }));
        if (live) setNext(b.next);
      }
      if (live) setHome(rows);
    })().catch((e) => live && setErr(tr((e as Error).message || 'This file could not be opened.')));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // search as you type, newest query wins
  useEffect(() => {
    const z = zim.current;
    if (!z || !q.trim()) return setHits(null);
    let live = true;
    const t = setTimeout(() => {
      z.search(q.trim(), 40)
        .then((r) => live && setHits(r.map((e) => ({ title: e.title, entry: e }))))
        .catch(() => live && setHits([]));
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, info]);

  const loadMore = async () => {
    const z = zim.current;
    if (!z || next === null) return;
    setMore(true);
    const b = await z.browse(next, 40).catch(() => ({ items: [], next: null }));
    setHome((h) => [...h, ...b.items.map((e) => ({ title: e.title, entry: e }))]);
    setNext(b.next);
    setMore(false);
  };

  const add = async (r: Row) => {
    const z = zim.current;
    if (!z || busy) return;
    tap('select');
    setBusy(r.title);
    try {
      const { entryForLink } = await import('../lib/formats/zim');
      const e = r.entry ?? (r.href && main.current ? await entryForLink(z, main.current, r.href) : null);
      if (!e) throw new Error(tr('That page is not in this archive.'));
      const { importZimEntry } = await import('../lib/zimImport');
      const m = await importZimEntry(z, e, { title: info?.title, creator: info?.creator }, archive?.id);
      onAdded(m);
    } catch (e) {
      console.warn('zim import failed', e);
      toast(tr((e as Error).message || 'Couldn’t add that page.'));
    } finally {
      setBusy(null);
    }
  };

  if (!file && !archive) return null;
  const rows = hits ?? home;
  return (
    <Sheet open onClose={onClose} title={archive ? archive.name : tr('Offline library')} className="zim-sheet">
      <div className="sheet-body zim">
        {err ? (
          <p className="zim-err">{err}</p>
        ) : !info ? (
          <div className="zim-wait"><PixelLoader size={4} gap={2} label={tr('Opening the archive…')} /></div>
        ) : (
          <>
            <div className="zim-head">
              {icon ? <img src={icon} alt="" /> : <span className="zim-ic"><Icon name="globe" size={22} /></span>}
              <div className="grow">
                <b>{info.title}</b>
                <small className="mono">
                  {[info.creator, info.language, info.date, `${info.count.toLocaleString()} ${tr('entries')}`].filter(Boolean).join(' · ')}
                </small>
              </div>
            </div>
            {info.description && <p className="muted zim-desc">{info.description}</p>}
            {read.length > 0 && !q && (
              <>
                <p className="zim-note mono">{tr('Read from this archive')}</p>
                <div className="zim-read">
                  {read.map((d) => (
                    <button key={d.id} className="zim-row" onClick={() => (tap('select'), onAdded(d))}>
                      <span className="grow">{d.name}</span>
                      {d.progress > 0.02 && <span className="zim-kind mono">{Math.round(d.progress * 100)}%</span>}
                      <Icon name="right" size={16} />
                    </button>
                  ))}
                </div>
              </>
            )}
            <input className="field" placeholder={tr('Search this archive')} value={q} onChange={(e) => setQ(e.target.value)} autoCapitalize="none" autoCorrect="off" enterKeyHint="search" />
            <p className="zim-note mono">{hits ? (hits.length ? (archive ? tr('Tap one to read it') : tr('Tap one to add it to your shelf')) : tr('Nothing starts with that')) : archive ? tr('From the archive’s front page') : tr('From the archive’s front page · tap to add to your shelf')}</p>
            <div className="zim-list">
              {rows.map((r, i) => (
                <button key={(r.entry?.index ?? r.href) + ':' + i} className="zim-row" disabled={!!busy} onClick={() => void add(r)}>
                  <span className="grow">{r.title}</span>
                  {busy === r.title ? <PixelLoader size={3} gap={1} /> : kindOf(r.entry?.mime) ? <span className="zim-kind mono">{kindOf(r.entry?.mime)}</span> : <Icon name="plus" size={16} />}
                </button>
              ))}
              {!hits && next !== null && (
                <button className="pill ghost zim-more" disabled={more} onClick={() => void loadMore()}>
                  {more ? '…' : tr('Show more')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
