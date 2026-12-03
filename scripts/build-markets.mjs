// Markets for the daily feed (docs/feed/markets.json): the main stock indices, the biggest companies, gold, oil and bitcoin,
// each with three months of daily closes, from Yahoo Finance's public chart service. Run by the same workflow as the feed;
// the app reads this file first and asks Yahoo itself only when it is missing or old. A failed run leaves the last file as it is.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const LIST = JSON.parse(readFileSync(new URL('../src/lib/markets-list.json', import.meta.url), 'utf8'));
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' };
const quotes = [];
for (const def of LIST) {
  for (const host of ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']) {
    try {
      const r = await fetch(`${host}/v8/finance/chart/${encodeURIComponent(def.sym)}?range=3mo&interval=1d`, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const res = (await r.json())?.chart?.result?.[0];
      const ts = res?.timestamp ?? [];
      const cl = res?.indicators?.quote?.[0]?.close ?? [];
      const series = ts.map((t, i) => ({ t: t * 1000, v: cl[i] })).filter((p) => typeof p.v === 'number' && isFinite(p.v)).map((p) => ({ t: p.t, v: Math.round(p.v * 1000) / 1000 }));
      if (!series.length) continue;
      const last = res.meta?.regularMarketPrice ?? series.at(-1).v;
      const prev = series.length > 1 ? series.at(-2).v : res.meta?.previousClose ?? last;
      quotes.push({ ...def, cur: res.meta?.currency ?? '', last, prev, series });
      break;
    } catch {
      /* the other host */
    }
  }
  await new Promise((r) => setTimeout(r, 250)); // gently
}
console.log(`markets: ${quotes.length} of ${LIST.length}`);
if (quotes.length < 10) process.exit(0); // keep the last good file
mkdirSync('docs/feed', { recursive: true });
writeFileSync('docs/feed/markets.json', JSON.stringify({ built: Date.now(), quotes }));
