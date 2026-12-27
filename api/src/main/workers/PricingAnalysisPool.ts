import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { PricingAnalysisRequest, PricingAnalysisResponse } from './pricing-analysis.worker';

/** Memory one analysis thread may use: a file that needs more fails alone. */
const WORKER_HEAP_MB = 256;
/** A thread with nothing to do goes after this long, giving its memory back. */
const IDLE_MS = 30_000;

export type PricingAnalysis = Extract<PricingAnalysisResponse, { ok: true }>;

interface Slot {
  worker: Worker;
  busy: boolean;
  idleTimer?: NodeJS.Timeout;
  pending?: { id: number; resolve: (value: PricingAnalysis) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
}

/** The worker file next to this one: `.ts` under tsx and Vitest, `.js` once built. */
function workerFile(): { file: string; execArgv?: string[] } {
  const here = fileURLToPath(import.meta.url);
  const extension = path.extname(here);
  const file = path.join(path.dirname(here), `pricing-analysis.worker${extension}`);
  if (extension !== '.ts') return { file };
  return { file, execArgv: ['--import', tsxInThread()] };
}

/**
 * A module that turns tsx on in the thread that imports it, for ES modules and for
 * CommonJS (pricing4ts). Neither `--import tsx` nor the flags of the main thread are
 * enough: before Node 24.11 tsx leaves threads out, counting on the main one's loader,
 * and the worker would not find the TypeScript files it imports.
 */
function tsxInThread(): string {
  const { resolve } = createRequire(import.meta.url);
  const [esm, cjs] = ['tsx/esm/api', 'tsx/cjs'].map(id => JSON.stringify(pathToFileURL(resolve(id)).href));
  return `data:text/javascript,${encodeURIComponent(`import tsx from ${esm}; tsx.register(); await import(${cjs});`)}`;
}

/**
 * Threads that read and analyse pricing files (pricing4ts and MiniZinc) for
 * collection uploads, so the API's event loop keeps answering meanwhile. Each
 * thread takes one file at a time; a file that takes too long or crashes its
 * thread fails alone, and the next file gets a new thread.
 */
export class PricingAnalysisPool {
  private readonly slots: Slot[] = [];
  private readonly queue: Array<() => void> = [];
  private nextId = 1;

  constructor(private readonly size: number) {}

  analyse(file: string, timeoutMs: number): Promise<PricingAnalysis> {
    return new Promise((resolve, reject) => {
      const run = () => this.dispatch(file, timeoutMs, resolve, reject);
      if (!this.acquire(run)) this.queue.push(run);
    });
  }

  /** Threads alive right now (for tests and diagnostics). */
  get threads(): number {
    return this.slots.length;
  }

  async close(): Promise<void> {
    const slots = this.slots.splice(0);
    await Promise.all(slots.map(slot => this.stop(slot, new Error('The analysis was stopped'))));
  }

  private acquire(run: () => void): boolean {
    const free = this.slots.find(slot => !slot.busy);
    if (free || this.slots.length < Math.max(1, this.size)) {
      run();
      return true;
    }
    return false;
  }

  private spawn(): Slot {
    const { file, execArgv } = workerFile();
    const worker = new Worker(file, {
      execArgv,
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
    });
    const slot: Slot = { worker, busy: false };
    worker.on('message', (response: PricingAnalysisResponse) => {
      const pending = slot.pending;
      if (!pending || pending.id !== response.id) return;
      clearTimeout(pending.timer);
      slot.pending = undefined;
      this.release(slot);
      if (response.ok) pending.resolve(response);
      else pending.reject(new Error(response.error));
    });
    const lost = (error: Error) => {
      this.remove(slot);
      const pending = slot.pending;
      slot.pending = undefined;
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.next();
    };
    worker.on('error', (error: Error) => {
      const outOfMemory = (error as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
      lost(new Error(outOfMemory
        ? 'This file needs more memory to be analysed than SPHERE allows.'
        : `The analysis of this file stopped unexpectedly: ${error.message}`));
    });
    worker.on('exit', code => {
      if (this.slots.includes(slot)) lost(new Error(`The analysis of this file stopped unexpectedly (code ${code}).`));
    });
    this.slots.push(slot);
    return slot;
  }

  private dispatch(
    file: string,
    timeoutMs: number,
    resolve: (value: PricingAnalysis) => void,
    reject: (error: Error) => void
  ) {
    let slot: Slot;
    try {
      slot = this.slots.find(candidate => !candidate.busy) ?? this.spawn();
    } catch (error) {
      reject(error as Error);
      return;
    }
    slot.busy = true;
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.worker.ref();
    const id = this.nextId++;
    const timer = setTimeout(() => {
      // MiniZinc may still be running for it: the thread goes, and the next file gets a new one.
      const pending = slot.pending;
      slot.pending = undefined;
      void this.stop(slot);
      pending?.reject(new Error(`Analysing this file took longer than ${Math.round(timeoutMs / 1000)} seconds.`));
      this.next();
    }, timeoutMs);
    slot.pending = { id, resolve, reject, timer };
    slot.worker.postMessage({ id, file } satisfies PricingAnalysisRequest);
  }

  private release(slot: Slot) {
    slot.busy = false;
    if (this.queue.length > 0) {
      this.next();
      return;
    }
    slot.worker.unref();
    slot.idleTimer = setTimeout(() => void this.stop(slot), IDLE_MS);
    slot.idleTimer.unref();
  }

  private next() {
    const run = this.queue.shift();
    if (run && !this.acquire(run)) this.queue.unshift(run);
  }

  private remove(slot: Slot) {
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
  }

  private async stop(slot: Slot, error?: Error) {
    this.remove(slot);
    if (error && slot.pending) {
      clearTimeout(slot.pending.timer);
      slot.pending.reject(error);
      slot.pending = undefined;
    }
    await slot.worker.terminate().catch(() => undefined);
  }
}
