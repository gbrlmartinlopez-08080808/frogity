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

/** what was found on an archive's front page, kept for this visit: opening it again is instant */
const homes = new Map<string, { info: ZimInfo; icon: Blob | null; rows: Row[]; next: number | null }>();
type View = 'cards' | 'list';
const savedView = (): View => {
  try {
    return localStorage.getItem('zim-view') === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
};

/** One article as a small card: its picture and opening words, read from the article once it comes into view. */
function ZimCard({ z, k, row, entry, busy, disabled, onPick }: { z: Zim; k: string; row: Row; entry: () => Promise<ZimEntry | null>; busy: boolean; disabled: boolean; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pv, setPv] = useState<{ img?: string; text?: string } | null>(null);
  const kind = kindOf(row.entry?.mime);
  useEffect(() => {
    const el = ref.current;
    if (!el || kind) return;
    let live = true;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((x) => x.isIntersecting)) return;
        io.disconnect();
        import('../lib/zimImport').then(({ zimPreview }) => zimPreview(z, k, entry)).then((p) => live && setPv(p));
      },
      { rootMargin: '200px 0px' },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button ref={ref} className={`zim-card${pv ? ' ready' : ''}`} disabled={disabled} onClick={onPick}>
      <span className="zim-pic" data-l={row.title.replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 1).toUpperCase()}>
        {pv?.img && <img src={pv.img} alt="" decoding="async" />}
        {kind && <span className="zim-kind mono">{kind}</span>}
        {busy && (
          <span className="zim-busy">
            <PixelLoader size={3} gap={1} />
          </span>
        )}
      </span>
      <b>{row.title}</b>
      {pv?.text ? <small>{pv.text}</small> : !kind && !pv ? <small className="zim-line" aria-hidden /> : null}
    </button>
  );
}

const SURPRISE = '\u0000surprise';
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
  const [view, setView] = useState<View>(savedView);
  const pickView = (v: View) => {
    tap('select');
    setView(v);
    try {
      localStorage.setItem('zim-view', v);
    } catch {
      /* remembered for this visit only */
    }
  };

  const key = archive?.id ?? file;
  useEffect(() => {
    if (!file && !archive) return;
    let live = true;
    let url: string | null = null;
    setInfo(null), setErr(null), setHome([]), setQ(''), setHits(null), setNext(null);
    (async () => {
      const { Zim } = await import('../lib/formats/zim');
      const z = archive ? await (await import('../lib/zimImport')).openArchive(archive) : await Zim.open(file!.blob ?? file!.source!);
      const kept = archive ? homes.get(archive.id) : undefined;
      if (kept) {
        // seen before during this visit: show it at once (the front page is looked up again only for its links' targets)
        if (!live) return;
        zim.current = z;
        if (kept.icon) setIcon((url = URL.createObjectURL(kept.icon)));
        setInfo(kept.info);
        setHome(kept.rows);
        setNext(kept.next);
        main.current = await z.mainPage().catch(() => null);
        return;
      }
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
      let nx: number | null = null;
      if (rows.length < 4) {
        const b = await z.browse(0, 40);
        rows = b.items.map((e) => ({ title: e.title, entry: e }));
        nx = b.next;
        if (live) setNext(b.next);
      }
      if (archive) homes.set(archive.id, { info: { ...i, title: i.title || archive.name }, icon: i.icon ?? null, rows, next: nx });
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
    setHome((h) => {
      const all = [...h, ...b.items.map((e) => ({ title: e.title, entry: e }))];
      const kept = archive ? homes.get(archive.id) : undefined;
      if (kept) homes.set(archive!.id, { ...kept, rows: all, next: b.next });
      return all;
    });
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

  const entryOf = (r: Row) => async () => {
    const z = zim.current;
    if (r.entry) return r.entry;
    if (!z || !r.href || !main.current) return null;
    const { entryForLink } = await import('../lib/formats/zim');
    return entryForLink(z, main.current, r.href);
  };

  /**
   * An article picked at random, and one worth reading: an archive also holds category pages, lists, disambiguations and stubs of
   * a few lines, so several are drawn and the first with real substance is opened (else the longest of them).
   */
  const surprise = async () => {
    const z = zim.current;
    if (!z || !info || busy) return;
    tap('select');
    setBusy(SURPRISE);
    try {
      const seen: { e: ZimEntry; n: number }[] = [];
      const tried = new Set<number>();
      // pages already on the shelf from this archive are not a surprise
      const onShelf = new Set(docs.filter((d) => d.zim?.archive && d.zim.archive === archive?.id).map((d) => d.name));
      /** how much there is to read in a page: the words of its paragraphs (menus, tables and references do not count) */
      const weigh = async (e: ZimEntry | null) => {
        if (!e || tried.has(e.index) || !/html/.test(e.mime) || onShelf.has(e.title)) return;
        tried.add(e.index);
        const t = e.title.trim();
        // "Category:…", "Template:…", "Portal:…", lists, disambiguations and front pages are not articles
        if (/^[^\s:]{2,24}:\S/.test(t) || /^(list of|lista de|liste d|index of|main page|portada|accueil)\b/i.test(t) || /\((disambiguation|desambiguación|homonymie)\)$/i.test(t)) return;
        const { bytes } = await z.content(e).catch(() => ({ bytes: new Uint8Array() }));
        const html = new TextDecoder().decode(bytes);
        const n = (html.match(/<p[\s>][\s\S]*?<\/p>/gi) ?? []).reduce((m, p) => m + p.replace(/<[^>]+>/g, '').trim().length, 0);
        if (n > 0) seen.push({ e, n });
      };
      const good = (min: number) => seen.filter((x) => x.n >= min);
      // up to three draws of ten: an archive can hold far more small pages (glossaries, categories) than articles
      for (let round = 0; round < 3 && good(5000).length < 2; round++) for (const e of await z.randomPages(10)) if ((await weigh(e), good(5000).length >= 2)) break;
      // little of substance drawn: the articles the archive's own front page offers, in a random order
      if (!good(1500).length) for (const r of [...home].sort(() => Math.random() - 0.5).slice(0, 12)) if ((await weigh(await entryOf(r)().catch(() => null)), good(1500).length >= 3)) break;
      // one of the real articles found, at random (or else the fullest page there was)
      const pool = good(5000).length ? good(5000) : good(1500).length ? good(1500) : [...seen].sort((x, y) => y.n - x.n).slice(0, 1);
      const best = pool[Math.floor(Math.random() * pool.length)] ?? null;
      setBusy(null);
      if (best && best.n > 0) return void add({ title: best.e.title, entry: best.e });
      toast(tr('Couldn’t add that page.'));
    } catch {
      setBusy(null);
      toast(tr('Couldn’t add that page.'));
    }
  };

  if (!file && !archive) return null;
  const rows = hits ?? home;
  const keyOf = (r: Row) => `${archive?.id ?? file?.name}:${r.entry?.index ?? r.href}`;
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
            <div className="zim-search">
              <Icon name="search" size={16} />
              <input className="field" placeholder={tr('Search this archive')} value={q} onChange={(e) => setQ(e.target.value)} autoCapitalize="none" autoCorrect="off" enterKeyHint="search" />
              {q && (
                <button className="zim-clear" aria-label={tr('Clear')} onClick={() => setQ('')}>
                  <Icon name="close" size={15} />
                </button>
              )}
            </div>
            <div className="zim-bar">
              <p className="zim-note mono" title={archive ? tr('Tap one to read it') : tr('Tap one to add it to your shelf')}>
                {hits ? (hits.length ? `${hits.length}${hits.length >= 40 ? '+' : ''} ${tr('found')}` : tr('Nothing starts with that')) : tr('Front page')}
              </p>
              {!q && (
                <button className="zim-dice" onClick={() => void surprise()} disabled={!!busy} aria-label={tr('Surprise me')}>
                  {busy === SURPRISE ? <PixelLoader size={2} gap={1} /> : tr('Surprise me')}
                </button>
              )}
              <span className="zim-views" role="group" aria-label={tr('View')}>
                <button className={view === 'cards' ? 'on' : ''} aria-label={tr('Cards')} aria-pressed={view === 'cards'} onClick={() => pickView('cards')}>
                  <Icon name="grid" size={15} />
                </button>
                <button className={view === 'list' ? 'on' : ''} aria-label={tr('List')} aria-pressed={view === 'list'} onClick={() => pickView('list')}>
                  <Icon name="list" size={15} />
                </button>
              </span>
            </div>
            <div className={`zim-list${view === 'cards' ? ' zim-cards' : ''}`}>
              {view === 'cards' && zim.current
                ? rows.map((r, i) => <ZimCard key={keyOf(r) + ':' + i} z={zim.current!} k={keyOf(r)} row={r} entry={entryOf(r)} busy={busy === r.title} disabled={!!busy} onPick={() => void add(r)} />)
                : rows.map((r, i) => (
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
