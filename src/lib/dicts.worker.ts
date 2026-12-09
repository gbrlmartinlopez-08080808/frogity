/// <reference lib="webworker" />
// Installs an offline dictionary away from the page: download, unzip, read and store, so reading never stutters while it runs.
import { storePack } from './dictStore';

self.onmessage = async (e: MessageEvent<{ id: string; urls: string[] }>) => {
  const { id, urls } = e.data;
  const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
  let res: Response | null = null;
  for (const u of urls) {
    try {
      const r = await fetch(u);
      if (r.ok && r.body) {
        res = r;
        break;
      }
    } catch {
      /* next */
    }
  }
  if (!res?.body) return post({ type: 'nofetch' });
  try {
    const total = Number(res.headers.get('content-length')) || 0;
    const meta = await storePack(id, res.body, (n) => post({ type: 'bytes', n, total }));
    post({ type: 'done', meta });
  } catch (err) {
    post({ type: 'error', message: (err as Error).message });
  }
};
