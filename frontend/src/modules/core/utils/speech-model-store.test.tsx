import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCaches } from '../../../../test/fake-model-cache';
import { modelPlan } from './speech-model';
import { deleteStoredModel, missingModel, onModelDeleted, probeCapabilities, storedModels, subscribeToModelStore } from './speech-model-store';

const GPU = { webgpu: true, shaderF16: true, deviceMemory: 8 };
const BASE = modelPlan('base', GPU).setups[0];
const TINY = modelPlan('tiny', GPU).setups[0];
const MB = 1_048_576;

let store: ReturnType<typeof fakeCaches>;

beforeEach(() => {
  store = fakeCaches();
  vi.stubGlobal('caches', store.caches);
});
afterEach(() => vi.unstubAllGlobals());

describe('the models this browser holds', () => {
  it('finds nothing, and creates no cache, before the first download', async () => {
    const missing = await missingModel(BASE);

    expect(missing.stored).toBe(false);
    // The model and the runtime.
    expect(Math.round(missing.bytes / MB)).toBe(98);
    expect(await storedModels()).toEqual({ models: { base: 0, tiny: 0 }, runtime: 0 });
    expect(store.opened()).toBe(0);
  });

  it('knows a model is here, and what each one and the runtime take', async () => {
    store.store(BASE);

    expect(await missingModel(BASE)).toEqual({ stored: true, bytes: 0 });
    // The runtime is shared: the other model needs only its own files.
    const tiny = await missingModel(TINY);
    expect(tiny.stored).toBe(false);
    expect(Math.round(tiny.bytes / MB)).toBe(48);

    const { models, runtime } = await storedModels();
    expect(Math.round(models.base / MB)).toBe(93);
    expect(models.tiny).toBe(0);
    // Its length header is the compressed one: the file itself is measured.
    expect(runtime).toBe(26_861_777);
  });

  it('counts what a download cut short left', async () => {
    store.store(BASE);
    store.entries.delete(`https://huggingface.co/${BASE.model}/resolve/main/onnx/encoder_model_fp16.onnx`);

    expect(await missingModel(BASE)).toEqual({ stored: false, bytes: 41_332_612 });
    expect(Math.round((await storedModels()).models.base / MB)).toBe(54);
  });

  it('deletes one model, and the runtime only with the last one', async () => {
    store.store(BASE);
    store.store(TINY);
    store.put('https://example.test/other', 10);
    const changed = vi.fn();
    const unsubscribe = subscribeToModelStore(changed);

    await deleteStoredModel('base');
    expect((await storedModels()).models.base).toBe(0);
    expect((await missingModel(TINY)).stored).toBe(true);
    expect((await storedModels()).runtime).toBeGreaterThan(0);

    await deleteStoredModel('tiny');
    expect(await storedModels()).toEqual({ models: { base: 0, tiny: 0 }, runtime: 0 });
    // Nothing else of the site goes.
    expect([...store.entries.keys()]).toEqual(['https://example.test/other']);
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('tells every tab that a model was deleted', async () => {
    store.store(BASE);
    const channels: FakeChannel[] = [];
    class FakeChannel {
      onmessage: (() => void) | null = null;
      closed = false;
      constructor(readonly name: string) {
        channels.push(this);
      }
      postMessage() {
        channels.filter(channel => channel !== this && channel.name === this.name).forEach(channel => channel.onmessage?.());
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    const deleted = vi.fn();
    onModelDeleted(deleted);

    await deleteStoredModel('base');

    expect(deleted).toHaveBeenCalledTimes(1);
    expect(channels.map(channel => channel.closed)).toEqual([false, true]);
  });

  it('takes blocked storage as an empty browser', async () => {
    vi.stubGlobal('caches', { has: async () => Promise.reject(new DOMException('Denied', 'SecurityError')) });

    expect((await missingModel(BASE)).stored).toBe(false);
    await expect(deleteStoredModel('base')).resolves.toBeUndefined();
  });
});

describe('what this browser can run', () => {
  it('takes a software adapter, or one that fails, as no GPU', async () => {
    const adapter = { features: { has: () => true }, info: { isFallbackAdapter: true } };
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => adapter }, deviceMemory: 8, hardwareConcurrency: 8 });
    expect(await probeCapabilities()).toMatchObject({ webgpu: false, shaderF16: false, deviceMemory: 8, cores: 8, mobile: false });

    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => Promise.reject(new Error('lost')) } });
    expect((await probeCapabilities()).webgpu).toBe(false);

    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: { has: () => true } }) }, userAgent: 'iPhone' });
    expect(await probeCapabilities()).toMatchObject({ webgpu: true, shaderF16: true, mobile: true });
  });
});
