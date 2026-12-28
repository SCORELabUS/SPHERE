import { MODEL_CACHE, RUNTIME_PREFIX, modelFiles } from '../src/modules/core/utils/speech-model';
import type { WhisperSetup } from '../src/modules/core/utils/voice-input';

/** The browser's Cache API, as far as voice input uses it, holding what a test puts in it. */
export function fakeCaches() {
  const entries = new Map<string, { bytes: number; headers: Record<string, string> }>();
  let exists = false;
  let opened = 0;

  const cache = {
    keys: async () => [...entries.keys()].map(url => ({ url })),
    match: async ({ url }: { url: string }) => {
      const entry = entries.get(url);
      return entry && { headers: new Headers(entry.headers), blob: async () => ({ size: entry.bytes }) };
    },
    delete: async ({ url }: { url: string }) => entries.delete(url),
  };

  return {
    caches: {
      has: async (name: string) => exists && name === MODEL_CACHE,
      open: async () => {
        opened++;
        return cache;
      },
    },
    entries,
    opened: () => opened,
    /** A file as Transformers.js stores it, with its real length. */
    put(url: string, bytes: number, headers: Record<string, string> = { 'content-length': String(bytes) }) {
      exists = true;
      entries.set(url, { bytes, headers });
    },
    /** Every file of a model, and the runtime, which jsDelivr sends compressed. */
    store(setup: WhisperSetup) {
      modelFiles(setup).forEach(file => this.put(file.url, file.bytes));
      this.put(`${RUNTIME_PREFIX}1.31.0/dist/ort-wasm-simd-threaded.asyncify.wasm`, 26_861_777, {
        'content-length': '4704500',
        'content-encoding': 'br',
      });
    },
  };
}
