/**
 * The microphone's samples as they come, through an AudioWorklet, so a recording can be
 * transcribed while it goes on (MediaRecorder only hands over compressed audio).
 */

const CAPTURE_PROCESSOR = 'sphere-voice-capture';
/** Samples per hand-over: about 40 ms at 48 kHz. */
const CAPTURE_BLOCK = 2048;

/** Runs on the audio thread: copies the first channel and posts it in blocks. */
const CAPTURE_WORKLET = `
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(${CAPTURE_BLOCK});
    this.filled = 0;
  }
  process(inputs) {
    const samples = inputs[0] && inputs[0][0];
    if (samples) {
      for (let i = 0; i < samples.length; i++) {
        this.block[this.filled++] = samples[i];
        if (this.filled === this.block.length) {
          this.port.postMessage(this.block, [this.block.buffer]);
          this.block = new Float32Array(${CAPTURE_BLOCK});
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('${CAPTURE_PROCESSOR}', VoiceCapture);
`;

let moduleUrl: string | null = null;

export interface VoiceCapture {
  /** The rate of the samples handed over: the audio device's. */
  readonly sampleRate: number;
  /** Starts handing over what `stream` hears, mono. */
  attach(stream: MediaStream, onSamples: (samples: Float32Array) => void): Promise<void>;
  /** Stops handing samples over and lets the audio go. */
  close(): void;
}

/**
 * Opens the audio context at once, from the click that starts recording, so the browser lets
 * it run; the microphone is attached once it is granted.
 */
export function openVoiceCapture(): VoiceCapture {
  const context = new AudioContext();
  let source: MediaStreamAudioSourceNode | null = null;
  let node: AudioWorkletNode | null = null;
  let closed = false;

  return {
    get sampleRate() {
      return context.sampleRate;
    },

    async attach(stream, onSamples) {
      moduleUrl ??= URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'text/javascript' }));
      await context.audioWorklet.addModule(moduleUrl);
      if (closed) return;
      source = context.createMediaStreamSource(stream);
      // No outputs: the node is a sink, so the browser runs it without playing anything back.
      node = new AudioWorkletNode(context, CAPTURE_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!closed) onSamples(event.data);
      };
      source.connect(node);
      await context.resume();
    },

    close() {
      if (closed) return;
      closed = true;
      if (node) node.port.onmessage = null;
      source?.disconnect();
      node?.disconnect();
      void context.close().catch(() => undefined);
    },
  };
}
