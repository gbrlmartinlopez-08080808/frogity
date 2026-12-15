// Wide tables (a Wikipedia list of national parks, of countries, of films…) on a phone. They stay tables, scrolled sideways, with
// two small helps: the column that names each row stays in view while the others slide under it, and a cell of long text gets room
// to be wide instead of a narrow strip that makes its whole row screens tall. Only classes are added: reading aloud, search and
// places are unchanged.

const clean = (s: string) => s.replace(/\[[^\]]{1,12}\]/g, '').replace(/\s+/g, ' ').trim();

export function tidyTables(root: HTMLElement) {
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>('table'))) {
    if (table.dataset.tw || table.closest('table table')) continue;
    table.dataset.tw = '1';
    const rows = Array.from(table.rows);
    const cols = Math.max(0, ...rows.map((r) => Array.from(r.cells).reduce((n, c) => n + Math.max(1, c.colSpan), 0)));
    if (cols < 4 || rows.length < 3) continue;
    table.classList.add('tw');
    // a cell spanning rows would leave the rows below it without a first cell of their own: then nothing is kept in view
    const spans = rows.some((r) => Array.from(r.cells).some((c) => c.rowSpan > 1));
    for (const r of rows) {
      const first = r.cells[0];
      if (!spans && first && !first.querySelector('img') && clean(first.textContent ?? '').length <= 48) first.classList.add('tw-name');
      for (const c of Array.from(r.cells)) if (clean(c.textContent ?? '').length > 140) c.classList.add('tw-long');
    }
  }
  // pictures whose size is known are decoded only near the screen; the others load at once, so that nothing grows under the reader
  root.querySelectorAll('img').forEach((img) => {
    img.decoding = 'async';
    if (img.getAttribute('width') && img.getAttribute('height')) img.loading = 'lazy';
  });
}
