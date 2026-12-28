import {
  MODEL_CACHE,
  RUNTIME_DOWNLOAD_BYTES,
  RUNTIME_PREFIX,
  WHISPER_SIZES,
  modelFiles,
  modelPrefix,
  type WhisperSize,
} from './speech-model';
import { isMobileDevice, type DeviceCapabilities, type WhisperSetup } from './voice-input';

/**
 * What this browser can run and which models it holds. The models' files are read straight
 * from the Cache API, where Transformers.js keeps them under their address, so looking for
 * them asks the network nothing.
 */

/** What the browser offers: a GPU, and how much memory. */
export async function probeCapabilities(): Promise<DeviceCapabilities> {
  const nav = (typeof navigator === 'undefined' ? {} : navigator) as {
    gpu?: {
      requestAdapter(options?: { powerPreference?: string }): Promise<{
        features: { has(name: string): boolean };
        isFallbackAdapter?: boolean;
        info?: { isFallbackAdapter?: boolean };
      } | null>;
    };
    deviceMemory?: number;
    hardwareConcurrency?: number;
    userAgent?: string;
  };
  let webgpu = false;
  let shaderF16 = false;
  try {
    // The adapter ONNX Runtime asks for; a software one (no GPU at hand) is slower than the CPU path.
    const adapter = await nav.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    webgpu = Boolean(adapter) && !adapter?.isFallbackAdapter && !adapter?.info?.isFallbackAdapter;
    shaderF16 = webgpu && Boolean(adapter?.features.has('shader-f16'));
  } catch {
    webgpu = false;
  }
  return {
    webgpu,
    shaderF16,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    mobile: isMobileDevice(nav),
  };
}

let probed: Promise<DeviceCapabilities> | null = null;

/** `probeCapabilities`, once per page: asking for the GPU takes a moment, and the answer decides which files are needed. */
export function deviceCapabilities(): Promise<DeviceCapabilities> {
  probed ??= probeCapabilities();
  return probed;
}

/** For tests: forgets the device. */
export const forgetCapabilities = (): void => {
  probed = null;
};

/** The models' cache if there is one: looking must not create it. */
async function openModelCache(): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(MODEL_CACHE))) return null;
    return await caches.open(MODEL_CACHE);
  } catch {
    // Storage can be blocked for the site. Nothing is kept then.
    return null;
  }
}

export interface MissingModel {
  /** Whether every file of the model is in the browser. */
  stored: boolean;
  /** What is left to download, the runtime included. */
  bytes: number;
}

/** What a setup still has to download. The runtime alone is not a missing model: it follows SPHERE's version. */
export async function missingModel(setup: WhisperSetup): Promise<MissingModel> {
  const cache = await openModelCache();
  const urls = cache ? (await cache.keys()).map(request => request.url) : [];
  const held = new Set(urls);
  const missing = modelFiles(setup).filter(file => !held.has(file.url));
  const runtime = urls.some(url => url.startsWith(RUNTIME_PREFIX) && url.endsWith('.wasm'));
  return {
    stored: missing.length === 0,
    bytes: missing.reduce((sum, file) => sum + file.bytes, runtime ? 0 : RUNTIME_DOWNLOAD_BYTES),
  };
}

const storeListeners = new Set<() => void>();

/** Told when this page downloaded or deleted a model. */
export function subscribeToModelStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export const modelStoreChanged = (): void => storeListeners.forEach(listener => listener());

/** Tells the browser's tabs that a model was deleted, so none keeps it in memory. */
const DELETED_CHANNEL = 'sphere:voice-model-deleted';

function announceDeletion() {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(DELETED_CHANNEL);
  channel.postMessage(null);
  channel.close();
}

/** Calls `listener` when any tab, this one included, deletes a model. For as long as the page lives. */
export function onModelDeleted(listener: () => void): void {
  if (typeof BroadcastChannel === 'undefined') return;
  new BroadcastChannel(DELETED_CHANNEL).onmessage = () => {
    listener();
    modelStoreChanged();
  };
}

export interface StoredModels {
  /** Bytes each model takes; 0 when the browser holds none of its files. */
  models: Record<WhisperSize, number>;
  /** Bytes of the runtime both models share. */
  runtime: number;
}

async function storedBytes(cache: Cache, request: Request): Promise<number> {
  const response = await cache.match(request);
  if (!response) return 0;
  // Transformers.js writes the real length; the runtime keeps the one it was sent compressed with.
  const length = Number(response.headers.get('content-length'));
  if (length > 0 && !response.headers.get('content-encoding')) return length;
  return (await response.blob()).size;
}

/** What the models take in this browser. */
export async function storedModels(): Promise<StoredModels> {
  const stored: StoredModels = { models: { base: 0, tiny: 0 }, runtime: 0 };
  const cache = await openModelCache();
  if (!cache) return stored;
  for (const request of await cache.keys()) {
    const size = WHISPER_SIZES.find(candidate => request.url.startsWith(modelPrefix(candidate)));
    if (size) stored.models[size] += await storedBytes(cache, request);
    else if (request.url.startsWith(RUNTIME_PREFIX)) stored.runtime += await storedBytes(cache, request);
  }
  return stored;
}

/** Deletes a model from this browser, and the runtime with the last one. */
export async function deleteStoredModel(size: WhisperSize): Promise<void> {
  const cache = await openModelCache();
  if (!cache) return;
  const requests = await cache.keys();
  const others = WHISPER_SIZES.filter(other => other !== size);
  const last = !requests.some(({ url }) => others.some(other => url.startsWith(modelPrefix(other))));
  const gone = requests.filter(({ url }) => url.startsWith(modelPrefix(size)) || (last && url.startsWith(RUNTIME_PREFIX)));
  await Promise.all(gone.map(request => cache.delete(request)));
  announceDeletion();
  modelStoreChanged();
}
