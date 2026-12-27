import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_VOICE_SETTINGS,
  downloadBytes,
  failureReport,
  modelFailureKind,
  modelFiles,
  modelPlan,
  parseVoiceSettings,
  plainUrl,
} from '../src/modules/core/utils/speech-model.ts';
import { VOICE_ERROR_MESSAGES, formatMegabytes, type VoiceErrorKind } from '../src/modules/core/utils/voice-input.ts';

const GPU = { webgpu: true, shaderF16: true, deviceMemory: 8, cores: 8 };
const WEAK = { webgpu: false, shaderF16: false, deviceMemory: 2, cores: 2 };

test('Automatic is the recommended model, and a chosen one is kept even where it may not fit', () => {
  assert.deepEqual([modelPlan('auto', GPU).size, modelPlan('auto', WEAK).size], ['base', 'tiny']);
  assert.equal(modelPlan('tiny', GPU).size, 'tiny');
  assert.equal(modelPlan('tiny', GPU).fits, true);

  const base = modelPlan('base', WEAK);
  assert.equal(base.size, 'base');
  assert.equal(base.recommended, 'tiny');
  // Told, not changed: every way to run it is still Whisper Base.
  assert.equal(base.fits, false);
  assert.deepEqual([...new Set(base.setups.map(setup => setup.model))], ['onnx-community/whisper-base']);
});

test('a plan knows the files it downloads and what they weigh', () => {
  const urls = modelFiles(modelPlan('base', GPU).setups[0]).map(file => file.url);
  assert.ok(urls.includes('https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/encoder_model_fp16.onnx'));
  assert.ok(urls.includes('https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/decoder_model_merged_quantized.onnx'));
  assert.ok(urls.includes('https://huggingface.co/onnx-community/whisper-base/resolve/main/tokenizer.json'));

  const size = (choice: 'base' | 'tiny', device: typeof GPU) => formatMegabytes(downloadBytes(modelPlan(choice, device).setups[0]));
  assert.deepEqual([size('base', GPU), size('tiny', GPU)], ['98 MB', '52 MB']);
  assert.deepEqual([size('base', WEAK), size('tiny', WEAK)], ['80 MB', '46 MB']);
});

test('stored settings are read whatever they hold', () => {
  assert.deepEqual(parseVoiceSettings(null), DEFAULT_VOICE_SETTINGS);
  assert.deepEqual(parseVoiceSettings('not json'), DEFAULT_VOICE_SETTINGS);
  assert.deepEqual(parseVoiceSettings('null'), DEFAULT_VOICE_SETTINGS);
  assert.deepEqual(parseVoiceSettings('{"enabled":false,"model":"tiny"}'), { enabled: false, model: 'tiny' });
  assert.deepEqual(parseVoiceSettings('{"enabled":"no","model":"large"}'), { enabled: true, model: 'auto' });
});

test('why a model did not load is told apart', () => {
  const kind = (message: string, requests: Array<{ url: string; reason: string }> = [], online = true) =>
    modelFailureKind(new Error(message), requests, online);
  const refused = [{ url: 'https://cdn.jsdelivr.net/x.wasm', reason: 'TypeError: Failed to fetch' }];

  assert.equal(kind('Failed to fetch'), 'download');
  assert.equal(kind('NetworkError when attempting to fetch resource.'), 'download');
  assert.equal(kind('Load failed'), 'download');
  assert.equal(kind('Failed to fetch', [], false), 'offline');
  // The runtime's download hides behind another error: the request that failed tells.
  assert.equal(kind('no available backend found. ERR: [wasm] null', refused), 'download');
  assert.equal(kind('no available backend found. ERR: [wasm] null'), 'model');

  assert.equal(kind('network error'), 'interrupted');
  assert.equal(kind('Error in body stream'), 'interrupted');
  assert.equal(kind('network error', [], false), 'offline');

  assert.equal(kind('Out of memory'), 'memory');
  assert.equal(kind('WebAssembly.Memory(): could not allocate memory'), 'memory');
  assert.equal(kind("Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"), 'memory');
  assert.equal(kind('Array buffer allocation failed'), 'memory');

  assert.equal(kind("Can't create a session. ERROR_CODE: 1, ERROR_MESSAGE: Unsupported model"), 'model');
});

test('each way of failing says something of its own to do', () => {
  const kinds: VoiceErrorKind[] = ['offline', 'download', 'interrupted', 'memory', 'worker', 'model'];
  assert.equal(new Set(kinds.map(kind => VOICE_ERROR_MESSAGES[kind])).size, kinds.length);
  for (const kind of kinds) assert.match(VOICE_ERROR_MESSAGES[kind], /try again/);
  assert.match(VOICE_ERROR_MESSAGES.download, /huggingface\.co, hf\.co or cdn\.jsdelivr\.net/);
});

test('the technical details hold what a report needs and no signed address', () => {
  assert.equal(plainUrl('https://us.aws.cdn.hf.co/file?Signature=secret#x'), 'https://us.aws.cdn.hf.co/file');
  const report = failureReport({
    kind: 'download',
    step: 'downloading the model',
    detail: 'TypeError: Failed to fetch',
    model: 'onnx-community/whisper-base',
    capabilities: GPU,
    online: true,
    userAgent: 'Brave',
    when: new Date('2026-12-22T17:11:07Z'),
  });
  assert.equal(
    report,
    [
      'SPHERE voice input: download while downloading the model',
      'When: 2026-12-22T17:11:07.000Z',
      'Model: onnx-community/whisper-base',
      'Error: TypeError: Failed to fetch',
      'Online: yes',
      'Device: WebGPU yes (shader-f16), memory 8 GB, 8 cores',
      'Browser: Brave',
    ].join('\n')
  );
  // What is not known is left out.
  assert.equal(failureReport({ kind: 'unsupported', when: new Date(0) }), 'SPHERE voice input: unsupported\nWhen: 1970-01-01T00:00:00.000Z');
});
