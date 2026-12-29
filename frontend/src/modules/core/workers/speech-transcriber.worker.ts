import * as transformers from '@huggingface/transformers';
import { errorText, isOutOfMemory } from '../utils/speech-model';
import type { SpeechWorkerRequest, SpeechWorkerResponse } from '../utils/speech-transcriber';
import { VoiceInputError } from '../utils/voice-input';
import { createWhisperEngine, type TransformersLib } from '../utils/whisper-engine';

/**
 * Whisper off the main thread. The model is downloaded from the Hugging Face Hub once the
 * user agrees and kept in the browser's cache; the audio never leaves this worker.
 */
const engine = createWhisperEngine(transformers as unknown as TransformersLib);
// The project's types are the page's (DOM), not a worker's.
const scope = self as unknown as {
  postMessage(message: SpeechWorkerResponse): void;
  onmessage: ((event: MessageEvent<SpeechWorkerRequest>) => void) | null;
};
const post = (message: SpeechWorkerResponse) => scope.postMessage(message);

scope.onmessage = async (event: MessageEvent<SpeechWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === 'load') {
      const loaded = await engine.load(request.plan, progress => post({ type: 'progress', id: request.id, progress }));
      post({ type: 'loaded', id: request.id, ...loaded });
      return;
    }
    const started = performance.now();
    const result = await engine.transcribe(request.plan, request.audio, request.languages);
    post({ type: 'transcribed', id: request.id, ms: Math.round(performance.now() - started), ...result });
  } catch (error) {
    const kind = error instanceof VoiceInputError ? error.kind : isOutOfMemory(error) ? 'memory' : 'failed';
    if (kind === 'failed') console.warn('Speech could not be transcribed', error);
    post({ type: 'error', id: request.id, kind, detail: error instanceof VoiceInputError ? error.detail : errorText(error) });
  }
};

// The page tells a script that never arrived from a model that did not load by this.
post({ type: 'ready' });
