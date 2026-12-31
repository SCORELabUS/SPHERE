import type { Pricing } from 'pricing4ts';
import { analyzePricingEnforceability } from './pricing-enforceability.ts';
import {
  COLLECTION_ZIP_SPHERE_CHECKS,
  ENFORCEABILITY_CHECK,
  PRICING_FILE_CHECKS,
  PRICING_SPHERE_CHECKS,
  READ_FILE_CHECK,
  ZIP_FILE_CHECK,
  checkPricingYaml,
  checkZipFile,
  collectionZipSphereResults,
  errorMessage,
  formatBytes,
  pricingSphereResults,
  uploadFailureOf,
  type BulkPricingError,
  type Check,
  type CheckDefinition,
  type CheckResult,
  type CheckStatus,
} from './upload-checks.ts';

/** `attention` waits for the user's answer to a question. */
export type ChecklistPhase = 'running' | 'attention' | 'passed' | 'failed' | 'cancelled';

export interface ChecklistQuestion {
  checkId: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  /** The cancel answer destroys something (e.g. deletes the collection). */
  cancelIsDestructive?: boolean;
}

/** What leaving the checklist does once it is over: its button and the flow's next step. */
export interface ChecklistDone {
  label: string;
  onDone?: () => void;
}

/**
 * A check SPHERE goes on with after the checklist is left: while it runs, the
 * checklist can be left with `label`, and `note` says what happens then.
 */
export interface ChecklistBackground {
  label: string;
  note: string;
  onLeave?: () => void;
}

export interface ChecklistState {
  runId: number;
  title: string;
  /** The file (or draft) being checked. */
  subject?: string;
  checks: Check[];
  phase: ChecklistPhase;
  summary?: string;
  question?: ChecklistQuestion;
  done?: ChecklistDone;
  /** Set while the rest goes on in SPHERE, so the user may leave the checklist meanwhile. */
  background?: ChecklistBackground;
}

export type ChecklistUpdate = (
  recipe: (state: ChecklistState | null) => ChecklistState | null
) => void;

/** How long each check shows as running, so the list fills in at a pace one can follow. */
export const CHECK_PACE_MS = 140;

let nextRunId = 1;

/**
 * One pass of the checklist. It only touches the state it started, so a later
 * run (or a closed checklist) is never changed by an earlier one finishing.
 */
export class ChecklistRun {
  readonly id = nextRunId++;
  private statuses = new Map<string, CheckStatus>();
  private pendingAnswer: ((answer: boolean) => void) | null = null;
  private readonly update: ChecklistUpdate;
  private readonly pace: () => Promise<void>;
  private leave: () => void = () => undefined;
  /** Whether the user left the checklist while SPHERE went on in the background. */
  detached = false;
  /** Resolves when the user leaves the checklist while SPHERE goes on. */
  readonly left: Promise<void>;

  constructor(update: ChecklistUpdate, pace: () => Promise<void> = () => Promise.resolve()) {
    this.update = update;
    this.pace = pace;
    this.left = new Promise(resolve => {
      this.leave = resolve;
    });
  }

  /** The user left the checklist; the flow stops showing anything. */
  detach() {
    this.detached = true;
    this.leave();
  }

  /** Lets the user leave the checklist while the rest goes on in SPHERE (or no longer, with `undefined`). */
  setBackground(background: ChecklistBackground | undefined) {
    this.patch(state => ({ ...state, background }));
  }

  start(init: { title: string; subject?: string; checks: CheckDefinition[] }) {
    this.statuses = new Map(init.checks.map(check => [check.id, 'pending' as CheckStatus]));
    this.update(() => ({
      runId: this.id,
      title: init.title,
      subject: init.subject,
      checks: init.checks.map(check => ({ ...check, status: 'pending' })),
      phase: 'running',
    }));
  }

  has(id: string) {
    return this.statuses.has(id);
  }

  statusOf(id: string): CheckStatus | undefined {
    return this.statuses.get(id);
  }

  private patch(recipe: (state: ChecklistState) => ChecklistState) {
    this.update(state => (state && state.runId === this.id ? recipe(state) : state));
  }

  set(id: string, patch: Partial<Pick<Check, 'status' | 'detail' | 'message' | 'items' | 'progress'>>) {
    if (!this.statuses.has(id)) return;
    if (patch.status) this.statuses.set(id, patch.status);
    this.patch(state => ({
      ...state,
      checks: state.checks.map(check => (check.id === id ? { ...check, ...patch } : check)),
    }));
  }

  apply(result: CheckResult) {
    this.set(result.id, {
      status: result.status,
      detail: result.detail,
      message: result.message,
      items: result.items,
      progress: undefined,
    });
  }

  /** Runs one check: it shows as running for at least one pace. A thrown error fails it. */
  async run(id: string, work: () => CheckResult | Promise<CheckResult>): Promise<CheckResult> {
    this.set(id, { status: 'running' });
    const [result] = await Promise.all([
      Promise.resolve()
        .then(work)
        .catch((error: unknown): CheckResult => ({ id, status: 'failed', message: errorMessage(error) })),
      this.pace(),
    ]);
    this.apply(result);
    return result;
  }

  /**
   * Shows results one after the other. Checks that never ran appear at once;
   * a check already settled is only changed when the result turns it into a failure.
   */
  async reveal(results: CheckResult[]) {
    for (const result of results) {
      const current = this.statuses.get(result.id);
      if (current === undefined) continue;
      if ((current === 'passed' || current === 'warning') && result.status !== 'failed') continue;
      if (result.status === 'skipped') {
        this.apply(result);
        continue;
      }
      this.set(result.id, { status: 'running' });
      await this.pace();
      this.apply(result);
    }
  }

  /** Marks a check as needing attention and waits for the user's answer. */
  ask(
    id: string,
    question: Omit<ChecklistQuestion, 'checkId'> & { message?: string }
  ): Promise<boolean> {
    const { message, ...rest } = question;
    this.set(id, { status: 'warning', ...(message ? { message } : {}) });
    this.patch(state => ({ ...state, phase: 'attention', question: { checkId: id, ...rest } }));
    return new Promise(resolve => {
      this.pendingAnswer = answer => {
        this.pendingAnswer = null;
        this.patch(state => ({ ...state, phase: 'running', question: undefined }));
        resolve(answer);
      };
    });
  }

  answer(value: boolean) {
    this.pendingAnswer?.(value);
  }

  finish(phase: Exclude<ChecklistPhase, 'running' | 'attention'>, summary: string, done?: ChecklistDone) {
    for (const [id, status] of this.statuses) {
      if (status === 'pending' || status === 'running') this.statuses.set(id, 'skipped');
    }
    this.patch(state => ({
      ...state,
      phase,
      summary,
      done,
      question: undefined,
      background: undefined,
      checks: state.checks.map(check =>
        check.status === 'pending' || check.status === 'running' ? { ...check, status: 'skipped' } : check
      ),
    }));
  }
}

const NOTHING_PUBLISHED = 'Nothing was published.';

// ------------------------------------------------------------ one pricing

/** Stops the upload before it is sent: failed (a check refused it) or cancelled (the user said no). */
export interface PreflightStop {
  stop: 'failed' | 'cancelled';
  error?: string;
}

export interface PricingUploadOptions<T> {
  /** The file the user picked; a draft written in SPHERE passes `text` instead. */
  file?: { name?: string; size: number; text(): Promise<string> };
  text?: string;
  /** The flow's own checks between the file and the upload, declared in `preflightChecks`. */
  preflight?: (pricing: Pricing, run: ChecklistRun) => Promise<PreflightStop | void>;
  upload: (pricing: Pricing, text: string) => Promise<T>;
  /** What the checklist says once it passed, and what leaving it does. */
  success: (value: T, pricing: Pricing) => { summary: string; done: ChecklistDone };
  /** The closing line when the file is refused. */
  invalidFileSummary?: string;
}

export type PricingUploadOutcome<T> =
  | { ok: true; pricing: Pricing; value: T }
  | { ok: false; stage: 'read' | 'file' | 'preflight' | 'sphere'; error: string; cause?: unknown };

/** The checks of a pricing upload, in the order they run. */
export function pricingUploadChecks(options: { readsFile: boolean; preflightChecks?: CheckDefinition[] }): CheckDefinition[] {
  const preflight = options.preflightChecks ?? [];
  const own = new Set(preflight.map(check => check.id));
  return [
    ...(options.readsFile ? [READ_FILE_CHECK] : []),
    ...PRICING_FILE_CHECKS,
    ENFORCEABILITY_CHECK,
    ...preflight,
    // A check the flow already makes before uploading is not listed twice.
    ...PRICING_SPHERE_CHECKS.filter(check => !own.has(check.id)),
  ];
}

/**
 * Checks a pricing file the way the upload forms always did, then uploads it
 * and reads SPHERE's checks from its answer. It never uploads a file the
 * forms would have refused, and uploads exactly what `upload` sends.
 */
export async function runPricingUpload<T>(run: ChecklistRun, options: PricingUploadOptions<T>): Promise<PricingUploadOutcome<T>> {
  let text = options.text ?? '';

  if (options.file) {
    const file = options.file;
    let readError: unknown = null;
    await run.run(READ_FILE_CHECK.id, async () => {
      try {
        text = await file.text();
        return { id: READ_FILE_CHECK.id, status: 'passed', detail: formatBytes(file.size) };
      } catch (error) {
        readError = error ?? new Error('The file could not be read.');
        return { id: READ_FILE_CHECK.id, status: 'failed', message: `The file could not be read. ${errorMessage(error)}`.trim() };
      }
    });
    if (readError) {
      run.finish('failed', NOTHING_PUBLISHED);
      return { ok: false, stage: 'read', error: errorMessage(readError), cause: readError };
    }
  }

  const report = checkPricingYaml(text);
  await run.reveal(report.results);
  if (!report.pricing) {
    run.finish('failed', options.invalidFileSummary ?? `${NOTHING_PUBLISHED} Fix the file and upload it again.`);
    return { ok: false, stage: 'file', error: report.error ?? '' };
  }
  const pricing = report.pricing;
  const enforceability = await run.run(ENFORCEABILITY_CHECK.id, () => {
    const { enforceable, issues, inferred } = analyzePricingEnforceability(pricing);
    return enforceable
      ? {
          id: ENFORCEABILITY_CHECK.id,
          status: 'passed',
          detail: 'Ready for enforcement',
          items: inferred.map(({ name, expression }) => ({ name, message: expression })),
        }
      : { id: ENFORCEABILITY_CHECK.id, status: 'warning', items: issues.map(issue => ({ name: issue.path.join('.'), message: issue.message })) };
  });
  if (enforceability.status !== 'passed') {
    const publish = await run.ask(ENFORCEABILITY_CHECK.id, {
      message: enforceability.status === 'warning'
        ? 'This pricing is not structurally ready for enforcement.'
        : 'SPHERE could not check whether this pricing is ready for enforcement.',
      text: 'Go back to make changes, or publish anyway.',
      confirmLabel: 'Publish anyway',
      cancelLabel: 'Go back',
    });
    if (!publish) {
      run.finish('cancelled', `Upload cancelled. ${NOTHING_PUBLISHED}`);
      return { ok: false, stage: 'preflight', error: '' };
    }
  }

  const stop = await options.preflight?.(pricing, run);
  if (stop) {
    run.finish(stop.stop, stop.stop === 'cancelled' ? `Upload cancelled. ${NOTHING_PUBLISHED}` : NOTHING_PUBLISHED);
    return { ok: false, stage: 'preflight', error: stop.error ?? '' };
  }

  run.set('upload', { status: 'running' });
  let value: T;
  try {
    value = await options.upload(pricing, text);
  } catch (error) {
    await run.reveal(pricingSphereResults(uploadFailureOf(error)));
    run.finish('failed', NOTHING_PUBLISHED);
    return { ok: false, stage: 'sphere', error: errorMessage(error), cause: error };
  }
  await run.reveal(pricingSphereResults(null));
  const { summary, done } = options.success(value, pricing);
  run.finish('passed', summary, done);
  return { ok: true, pricing, value };
}

// ------------------------------------------------------- collection ZIP

/** What a collection upload ends with: the files left out, and why it stopped if it did. */
export interface CollectionZipAnswer {
  pricingsWithErrors?: BulkPricingError[];
  /** Set when SPHERE stopped before adding every pricing (the collection keeps those it added). */
  stopped?: string;
}

/** An upload SPHERE goes on with in the background: its end, and how to stop waiting for it. */
export interface CollectionZipFollow<T> {
  done: Promise<T>;
  cancel: () => void;
}

export interface CollectionZipOptions<T extends CollectionZipAnswer> {
  file: { name: string; size: number };
  upload: () => Promise<T>;
  /**
   * For an answer whose pricings SPHERE adds in the background: follows them,
   * reporting how many were handled, until the end. `null` when nothing is left to wait for.
   */
  follow?: (value: T, progress: (processed: number, total: number) => void) => CollectionZipFollow<T> | null;
  /** While following, the checklist can be left with this (the upload goes on). */
  background?: ChecklistBackground;
  /** Called when the user would rather not keep a collection that misses some pricings. */
  discard: (value: T) => Promise<void>;
  /** What leaving the checklist does once the collection exists (or was deleted). */
  done: ChecklistDone;
}

export type CollectionZipOutcome<T> =
  | { ok: true; value: T; kept: boolean; inBackground?: boolean }
  | { ok: false; stage: 'file' | 'sphere' | 'discard'; error: string; cause?: unknown };

export const COLLECTION_ZIP_CHECKS: CheckDefinition[] = [ZIP_FILE_CHECK, ...COLLECTION_ZIP_SPHERE_CHECKS];

export async function runCollectionZipUpload<T extends CollectionZipAnswer>(
  run: ChecklistRun,
  options: CollectionZipOptions<T>
): Promise<CollectionZipOutcome<T>> {
  const zip = await run.run(ZIP_FILE_CHECK.id, () => checkZipFile(options.file));
  if (zip.status === 'failed') {
    run.finish('failed', 'Nothing was uploaded.');
    return { ok: false, stage: 'file', error: zip.message ?? '' };
  }

  run.set('upload', { status: 'running' });
  let value: T;
  try {
    value = await options.upload();
  } catch (error) {
    await run.reveal(collectionZipSphereResults(uploadFailureOf(error)));
    run.finish('failed', 'The collection was not created.');
    return { ok: false, stage: 'sphere', error: errorMessage(error), cause: error };
  }

  const following = options.follow?.(value, (processed, total) =>
    run.set('pricings', { status: 'running', progress: { done: processed, total } })
  );
  if (following) {
    // The collection exists; its pricings are added in SPHERE, which may take minutes.
    await run.reveal(collectionZipSphereResults(null).filter(result => result.id !== 'pricings'));
    run.set('pricings', { status: 'running' });
    if (options.background) run.setBackground(options.background);
    const ended = await Promise.race([following.done, run.left.then(() => null)]);
    if (ended === null || run.detached) {
      following.cancel();
      return { ok: true, value, kept: true, inBackground: true };
    }
    run.setBackground(undefined);
    value = ended;
  }

  const missing = value.pricingsWithErrors ?? [];
  if (value.stopped) {
    await run.reveal(collectionZipSphereResults(null, missing, value.stopped));
    run.finish('failed', 'The collection keeps the pricings added before the upload stopped.', options.done);
    return { ok: true, value, kept: true };
  }
  await run.reveal(collectionZipSphereResults(null, missing));
  if (missing.length === 0) {
    run.finish('passed', 'The collection was created with every pricing of the ZIP.', options.done);
    return { ok: true, value, kept: true };
  }

  const keep = await run.ask('pricings', {
    text: 'Keep the collection and add those pricings again by hand, or delete it?',
    confirmLabel: 'Keep collection',
    cancelLabel: 'Delete collection',
    cancelIsDestructive: true,
  });
  if (keep) {
    run.finish('passed', 'The collection was created without the pricings listed above.', options.done);
    return { ok: true, value, kept: true };
  }
  try {
    await options.discard(value);
  } catch (error) {
    run.finish('failed', `The collection could not be deleted. ${errorMessage(error)}`.trim(), options.done);
    return { ok: false, stage: 'discard', error: errorMessage(error), cause: error };
  }
  run.finish('cancelled', 'The collection was deleted.', options.done);
  return { ok: true, value, kept: false };
}
