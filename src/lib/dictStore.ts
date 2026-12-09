// The offline dictionaries' own database, and how a downloaded pack is stored in it. Used by the app and by the worker that installs
// packs (so a pack being unpacked and stored never makes the page stutter).
let dbp: Promise<IDBDatabase> | null = null;
export function openDicts(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('frogity-dict', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('shards');
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error);
    };
  });
  return dbp;
}
export async function putShards(entries: [string, unknown][]) {
  const d = await openDicts();
  for (let i = 0; i < entries.length; i += 200) {
    const part = entries.slice(i, i + 200);
    await new Promise<void>((res, rej) => {
      const tx = d.transaction('shards', 'readwrite');
      const st = tx.objectStore('shards');
      for (const [k, v] of part) st.put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }
}
export async function dropShards(prefix: string) {
  const d = await openDicts();
  await new Promise<void>((res, rej) => {
    const tx = d.transaction('shards', 'readwrite');
    tx.objectStore('shards').delete(IDBKeyRange.bound(prefix, prefix + '￿'));
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
const pause = () => new Promise((r) => setTimeout(r, 0));
/**
 * Unzips and stores a pack as it arrives (one line of facts, then one line per piece of the dictionary), so the whole dictionary is
 * never held at once. Returns the facts line. `onBytes` gets the number of downloaded bytes so far.
 */
export async function storePack(id: string, body: ReadableStream<Uint8Array>, onBytes: (n: number) => void): Promise<{ words: number }> {
  let got = 0;
  const counted = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        got += chunk.length;
        onBytes(got);
        c.enqueue(chunk);
      },
    }),
  );
  const lines = counted.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>).pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>).getReader();
  await dropShards(id + ':');
  let buf = '';
  let meta: { words: number } | null = null;
  let batch: [string, unknown][] = [];
  let since = performance.now();
  const take = async (line: string) => {
    if (!line.trim()) return;
    const o = JSON.parse(line);
    if (!meta) {
      meta = o;
      return;
    }
    batch.push([`${id}:${o.k}`, o.v]);
    if (batch.length >= 40) {
      await putShards(batch);
      batch = [];
    }
    // (on the page itself, never more than a few milliseconds without letting it draw)
    if (performance.now() - since > 12) {
      await pause();
      since = performance.now();
    }
  };
  for (;;) {
    const { done, value } = await lines.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      await take(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  }
  await take(buf);
  if (batch.length) await putShards(batch);
  if (!meta) throw new Error('The dictionary could not be downloaded. Check the connection and try again.');
  return meta;
}
