import { useEffect, useRef, useState } from 'react';
import { tap } from '../lib/native';
import { tr } from '../lib/i18n';

/**
 * A bar to move through the whole book (or track) with a finger, like a music player's. While it is held, a label
 * above the thumb says where it would land; `onChange` is called as it moves (`final` when the finger lifts).
 */
/** chapter ticks, never closer than a twelfth of the bar: a book with many short chapters reads as a calm line, not a row of dashes */
function thin(ticks?: number[]) {
  const out: number[] = [];
  for (const t of ticks ?? []) if (t > 0.04 && t < 0.96 && (!out.length || t - out[out.length - 1] >= 0.085)) out.push(t);
  return out;
}

export interface ScrubSection {
  title: string;
  at: number; // 0…1 along the bar
  /** 1 for a chapter, 2 and more for the parts inside it */
  level?: number;
}
export interface ScrubMark {
  at: number;
  last?: boolean;
  label?: string;
}
const HOLD_MS = 450; // held this long without travelling: the contents open
const SLOP = 14; // px a finger may wander and still count as held still
const MARK_HIT = 18; // px around a bookmark that a tap counts as on it

/**
 * The position bar. Touch and slide: the book follows the finger (snapping to chapter starts and bookmarks). Tap: the book goes
 * there (or, on a yellow bookmark, to that bookmark exactly). Hold still for a moment: the bar freezes, the book stays where it
 * is, and the book's contents open above it, with the part you are in marked and your bookmarks among the chapters.
 */
export function Scrub({
  value,
  label,
  onChange,
  className = '',
  ariaLabel,
  sections,
  onSection,
  ticks,
  marks,
  onMark,
}: {
  value: number;
  label: (v: number) => string;
  onChange: (v: number, final: boolean) => void;
  className?: string;
  ariaLabel: string;
  sections?: () => ScrubSection[];
  onSection?: (i: number) => void;
  /** where the book's chapters start (0…1): shown along the bar all the time, as small breaks in it */
  ticks?: number[];
  /** the bookmarks (0…1), in yellow; the newest one is marked a little larger */
  marks?: ScrubMark[];
  /** go to bookmark `i` (of `marks`) exactly */
  onMark?: (i: number) => void;
}) {
  const [secs, setSecs] = useState<ScrubSection[]>([]);
  const [list, setList] = useState(false);
  const holdT = useRef(0);
  const down = useRef({ x: 0, moved: false, opened: false, on: false, t: 0 });
  const snapped = useRef('');
  const track = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const width = () => track.current?.getBoundingClientRect().width ?? 300;
  /** the bookmark under the finger, if any */
  const markAt = (x: number) => {
    if (!marks?.length) return -1;
    const w = width();
    let best = -1;
    let d = MARK_HIT + 1;
    marks.forEach((m, i) => {
      const dd = Math.abs(m.at - x) * w;
      if (dd < d) (d = dd), (best = i);
    });
    return d <= MARK_HIT ? best : -1;
  };
  /** while sliding, the finger snaps to a bookmark or a chapter start that it passes close to */
  const snap = (x: number) => {
    const w = width();
    const mi = markAt(x);
    if (mi >= 0 && Math.abs(marks![mi].at - x) * w < 12) {
      if (snapped.current !== 'm' + mi) tap('select');
      snapped.current = 'm' + mi;
      return marks![mi].at;
    }
    const near = secs.findIndex((s) => Math.abs(s.at - x) * w < 10);
    if (near >= 0) {
      if (snapped.current !== 's' + near) tap('select');
      snapped.current = 's' + near;
      return secs[near].at;
    }
    snapped.current = '';
    return x;
  };
  const secAt = (x: number) => {
    let i = -1;
    secs.forEach((s, k) => s.at <= x + 0.0005 && (i = k));
    return i;
  };
  const [held, setHeld] = useState<number | null>(null);
  // after the finger lifts the bar stays where it was let go until the book has caught up, so it never snaps back and forth
  const [rest, setRest] = useState<number | null>(null);
  const restT = useRef(0);
  const settle = (x: number) => {
    setRest(x);
    clearTimeout(restT.current);
    restT.current = window.setTimeout(() => setRest(null), 600);
  };
  const v = held ?? rest ?? value;
  const openList = () => {
    if (down.current.moved || down.current.opened) return;
    down.current.opened = true;
    tap('medium');
    setHeld(null);
    end();
    setList(true);
  };
  const at = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width));
  };
  const last = useRef(0);
  const end = () => window.dispatchEvent(new CustomEvent('frogity:scrub', { detail: false }));
  // the contents open on the part you are in
  useEffect(() => {
    if (!list) return;
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>('.here')?.scrollIntoView({ block: 'center' }));
  }, [list]);
  // chapters and bookmarks together, in the order they come in the book
  const rows = list
    ? [...secs.map((s, i) => ({ kind: 's' as const, i, at: s.at })), ...(marks ?? []).map((m, i) => ({ kind: 'm' as const, i, at: m.at }))].sort((a, b) => a.at - b.at || (a.kind === 's' ? -1 : 1))
    : [];
  const here = secAt(value);
  const minLevel = secs.reduce((a, s) => Math.min(a, s.level ?? 1), 9);
  return (
    <div
      className={`scrub ${className}${held !== null ? ' held' : ''}`}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      aria-valuetext={label(v)}
      tabIndex={0}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 0.01 : e.key === 'ArrowLeft' ? -0.01 : 0;
        if (d) onChange(Math.max(0, Math.min(1, value + d)), true);
      }}
      onPointerDown={(e) => {
        if (list) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        clearTimeout(restT.current);
        setRest(null);
        const found = sections?.() ?? [];
        setSecs(found);
        down.current = { x: e.clientX, moved: false, opened: false, on: true, t: performance.now() };
        clearTimeout(holdT.current);
        // held still: the bar freezes and the contents open (the book has not moved: nothing happens until the finger travels)
        if (found.length > 0 || marks?.length)
          holdT.current = window.setTimeout(openList, HOLD_MS);
        window.dispatchEvent(new CustomEvent('frogity:scrub', { detail: true }));
        setHeld(at(e.clientX));
        tap('select');
      }}
      onPointerMove={(e) => {
        if (!down.current.on || down.current.opened) return;
        if (!down.current.moved && Math.abs(e.clientX - down.current.x) <= SLOP) return;
        if (!down.current.moved) {
          down.current.moved = true;
          clearTimeout(holdT.current);
        }
        const x = snap(at(e.clientX));
        setHeld(x);
        // the content follows the finger, a few times a second (smooth on slow phones too)
        const now = performance.now();
        if (now - last.current > 90) {
          last.current = now;
          onChange(x, false);
        }
      }}
      onPointerUp={(e) => {
        clearTimeout(holdT.current);
        const was = down.current.on;
        // held long enough, even if the phone was too busy to say so in time: that was a hold, not a tap
        if (was && !down.current.moved && !down.current.opened && performance.now() - down.current.t >= HOLD_MS && (secs.length || marks?.length)) openList();
        down.current.on = false;
        if (down.current.opened || !was) return;
        setHeld(null);
        end();
        if (!down.current.moved) {
          // a tap: on a bookmark it goes to the bookmark itself; anywhere else, to that place
          const mi = markAt(at(e.clientX));
          if (mi >= 0 && onMark) {
            settle(marks![mi].at);
            tap('medium');
            return onMark(mi);
          }
        }
        const x = down.current.moved ? snap(at(e.clientX)) : at(e.clientX);
        settle(x);
        onChange(x, true);
      }}
      onPointerCancel={() => {
        clearTimeout(holdT.current);
        down.current.on = false;
        setHeld(null);
        end();
      }}
    >
      <div className="scrub-track" ref={track}>
        <i className="scrub-fill" style={{ width: `${v * 100}%` }} />
        {held === null && !list && thin(ticks).map((t, i) => <i key={`t${i}`} className="scrub-tick" style={{ left: `${t * 100}%` }} />)}
        {marks?.map((m, i) => <i key={`m${i}`} className={`scrub-mark${m.last ? ' last' : ''}`} style={{ left: `${m.at * 100}%` }} />)}
        <i className="scrub-thumb" style={{ left: `${v * 100}%` }} />
        {(held !== null || list) &&
          secs.map((s, i) => <i key={i} className="scrub-sec" style={{ left: `${s.at * 100}%` }} />)}
        {held !== null && !list && (
          <span className="scrub-tip mono" style={{ left: `clamp(76px, ${v * 100}%, calc(100% - 76px))` }}>
            {!down.current.moved && markAt(v) >= 0 ? (
              <b className="scrub-sname">{marks![markAt(v)].label || tr('Bookmark')}</b>
            ) : (
              secAt(v) >= 0 && <b className="scrub-sname">{secs[secAt(v)].title}</b>
            )}
            {down.current.moved || !(secs.length || marks?.length) ? label(v) : tr('hold for contents')}
          </span>
        )}
      </div>
      {list && (
        <>
          <div className="scrub-scrim" onPointerDown={(e) => (e.stopPropagation(), setList(false))} />
          <div className="scrub-list" ref={listRef} role="listbox" aria-label={tr('Contents')} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
            <div className="scrub-list-h">
              <b>{tr('Contents')}</b>
              <span className="mono">{Math.round(value * 100)}%</span>
            </div>
            {rows.map((r) =>
              r.kind === 's' ? (
                <button
                  key={'s' + r.i}
                  role="option"
                  aria-selected={here === r.i}
                  className={`${here === r.i ? 'here' : ''} lv${Math.min(3, (secs[r.i].level ?? 1) - minLevel + 1)}`}
                  onClick={() => {
                    tap('select');
                    setList(false);
                    onSection?.(r.i);
                  }}
                >
                  <span>{secs[r.i].title}</span>
                  {here === r.i ? <em className="mono">{tr('you are here')}</em> : <small className="mono">{Math.round(secs[r.i].at * 100)}%</small>}
                </button>
              ) : (
                <button
                  key={'m' + r.i}
                  role="option"
                  aria-selected={false}
                  className="bm"
                  onClick={() => {
                    tap('select');
                    setList(false);
                    onMark?.(r.i);
                  }}
                >
                  <i className="dot" />
                  <span>{marks![r.i].label || tr('Bookmark')}</span>
                  <small className="mono">{Math.round(marks![r.i].at * 100)}%</small>
                </button>
              ),
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The same bar, for when the controls are tucked away: a slim rail on the right edge while scrolling, along the bottom
 * while turning pages. It is only grabbed where the handle is (so scrolling and swiping are never in its way), and a label
 * says where the finger would land. `value` follows the page through the CSS variable `--p` (set on the reader), so it
 * never makes the reader redraw.
 */
export function EdgeScrub({ vertical, label, onChange, ariaLabel }: { vertical: boolean; label: (v: number) => string; onChange: (v: number, final: boolean) => void; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const last = useRef(0);
  const at = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const t = 52;
    return vertical ? Math.max(0, Math.min(1, (e.clientY - r.top - t / 2) / Math.max(1, r.height - t))) : Math.max(0, Math.min(1, (e.clientX - r.left - 22 - t / 2) / Math.max(1, r.width - 44 - t)));
  };
  const style = held !== null ? ({ ['--p' as string]: held } as React.CSSProperties) : undefined;
  return (
    <div ref={box} className={`edge ${vertical ? 'v' : 'h'}${held !== null ? ' held' : ''}`} style={style}>
      <i className="edge-line" />
      <b className="edge-thumb" />
      <div
        className="edge-hit"
        role="slider"
        aria-label={ariaLabel}
        aria-valuetext={label(held ?? 0)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const x = at(e);
          setHeld(x);
          tap('select');
          window.dispatchEvent(new CustomEvent('frogity:scrub', { detail: true }));
          onChange(x, false);
        }}
        onPointerMove={(e) => {
          if (held === null) return;
          const x = at(e);
          setHeld(x);
          const now = performance.now();
          if (now - last.current > 90) {
            last.current = now;
            onChange(x, false);
          }
        }}
        onPointerUp={(e) => {
          if (held === null) return;
          const x = at(e);
          setHeld(null);
          window.dispatchEvent(new CustomEvent('frogity:scrub', { detail: false }));
          onChange(x, true);
        }}
        onPointerCancel={() => {
          setHeld(null);
          window.dispatchEvent(new CustomEvent('frogity:scrub', { detail: false }));
        }}
      />
      {held !== null && <span className="scrub-tip mono">{label(held)}</span>}
    </div>
  );
}
