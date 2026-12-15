// Wide tables (a Wikipedia list of national parks, of countries, of films…) are unreadable on a phone: columns squeezed, rows as
// tall as their longest cell, most of the table off to the side. On a narrow screen each row becomes a card instead: its picture on
// top, its name as a title, then every other column as a labelled line. A small button above the table switches back to the grid.
// Only classes and attributes are added (and that button, which holds no text), so reading aloud, search and places are unchanged.

import { tr } from '../lib/i18n';

const MIN_COLS = 4;
const MIN_ROWS = 2;
const clean = (s: string) => s.replace(/\[[^\]]{1,12}\]/g, '').replace(/\s+/g, ' ').trim();

/** The labels of a table's columns, from its header row (spans taken into account), or null when it has none. */
function headers(table: HTMLTableElement): { row: HTMLTableRowElement; labels: string[] } | null {
  const row = Array.from(table.rows).find((r) => r.cells.length > 1 && Array.from(r.cells).every((c) => c.tagName === 'TH'));
  if (!row) return null;
  const labels: string[] = [];
  for (const c of Array.from(row.cells)) {
    const x = c.cloneNode(true) as HTMLElement;
    x.querySelectorAll('sup, .reference, style').forEach((n) => n.remove());
    const t = clean(x.textContent ?? '');
    for (let k = 0; k < Math.max(1, c.colSpan); k++) labels.push(t);
  }
  return { row, labels };
}

/** True when a cell is mostly a picture (an image with at most a short caption). */
const isPicture = (c: HTMLElement) => !!c.querySelector('img') && clean(c.textContent ?? '').length < 40;

export function cardTables(root: HTMLElement) {
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>('table'))) {
    if (table.dataset.tc || table.closest('table table') || table.matches('.infobox, .sidebar, .wikitable.mw-collapsed')) continue;
    const h = headers(table);
    if (!h || h.labels.length < MIN_COLS) continue;
    const body = Array.from(table.rows).filter((r) => r !== h.row && !r.closest('thead') && !Array.from(r.cells).every((c) => c.tagName === 'TH'));
    // cells that span several rows cannot be read row by row: such tables stay grids
    if (body.length < MIN_ROWS || body.some((r) => Array.from(r.cells).some((c) => c.rowSpan > 1))) continue;
    table.dataset.tc = '1';
    table.classList.add('tc');
    h.row.classList.add('tc-head');
    const picCol = h.labels.findIndex((l) => /^(image|images|picture|photo|photograph|imagen|foto|fotografía|photographie|bild|immagine|imagem)$/i.test(l));
    for (const r of body) {
      let col = 0;
      let titled = false;
      for (const c of Array.from(r.cells)) {
        const label = h.labels[col] ?? '';
        col += Math.max(1, c.colSpan);
        const text = clean(c.textContent ?? '');
        if (!text && !c.querySelector('img')) {
          c.classList.add('tc-empty');
          continue;
        }
        if (isPicture(c) && (picCol < 0 || h.labels[picCol] === label)) {
          c.classList.add('tc-pic');
          continue;
        }
        // the row's name: its header cell, or else its first cell with words
        if (!titled && (c.tagName === 'TH' || col === Math.max(1, c.colSpan) || !r.querySelector('th'))) {
          c.classList.add('tc-title');
          titled = true;
          continue;
        }
        if (label && label.toLowerCase() !== text.toLowerCase()) c.dataset.label = label;
      }
    }
    // the switch between cards and the grid (an icon only: nothing in it is read aloud)
    const cap = table.caption ?? table.createCaption();
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tc-switch';
    b.setAttribute('aria-label', tr('Show as a table'));
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const grid = table.classList.toggle('tc-grid');
      b.setAttribute('aria-label', tr(grid ? 'Show as cards' : 'Show as a table'));
    });
    cap.prepend(b);
  }
  // long pages of pictures (a list with an image in every row) are decoded only when they come near the screen
  root.querySelectorAll('img').forEach((img) => {
    img.loading = 'lazy';
    img.decoding = 'async';
  });
}
