// The characters of a book are gathered here, away from the page, so reading never stutters while a long novel is looked through.
import { listCharacters } from './character';

self.onmessage = (e: MessageEvent<{ text: string; upTo: number }>) => {
  try {
    (self as unknown as Worker).postMessage({ ok: true, list: listCharacters(e.data.text, e.data.upTo) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String(err) });
  }
};
