import jsYaml from 'js-yaml';
import { retrievePricingFromYaml, type Pricing } from 'pricing4ts';

/**
 * The checks shown while a pricing (or a ZIP of pricings) is uploaded.
 *
 * The browser's checks are the ones the upload forms always made before
 * sending anything: `retrievePricingFromYaml` decides, exactly as before, and
 * the steps only show where it stopped. SPHERE's checks are read from its
 * answer to the upload itself.
 */

/** `warning` waits for the user's decision or reports a partial result; `skipped` never ran. */
export type CheckStatus = 'pending' | 'running' | 'passed' | 'failed' | 'warning' | 'skipped';

/** What the browser checks before sending, and what SPHERE answers. */
export type CheckGroup = 'file' | 'sphere';

export interface CheckDefinition {
  id: string;
  label: string;
  group: CheckGroup;
}

/** One file (or other item) behind a partial result, e.g. a pricing of a ZIP that could not be read. */
export interface CheckItem {
  name: string;
  message?: string;
}

export interface CheckResult {
  id: string;
  status: Exclude<CheckStatus, 'pending' | 'running'>;
  /** What was found, e.g. "4 plans". */
  detail?: string;
  /** Why it failed, or what needs a decision. */
  message?: string;
  items?: CheckItem[];
}

export interface Check extends CheckDefinition {
  status: CheckStatus;
  detail?: string;
  message?: string;
  items?: CheckItem[];
  /** How far a long check has gone (e.g. the pricings SPHERE added so far). */
  progress?: { done: number; total: number };
}

export const ENFORCEABILITY_CHECK: CheckDefinition = { id: 'enforceability', label: 'Enforceability', group: 'file' };

export const READ_FILE_CHECK: CheckDefinition = { id: 'read', label: 'Read the file', group: 'file' };

/** The parts of a Pricing2Yaml file, in the order pricing4ts reads them. */
export const PRICING_FILE_CHECKS: CheckDefinition[] = [
  { id: 'syntax', label: 'YAML syntax', group: 'file' },
  { id: 'document', label: 'Pricing2Yaml document', group: 'file' },
  { id: 'general', label: 'General information', group: 'file' },
  { id: 'features', label: 'Features', group: 'file' },
  { id: 'usageLimits', label: 'Usage limits', group: 'file' },
  { id: 'plans', label: 'Plans', group: 'file' },
  { id: 'addOns', label: 'Add-ons', group: 'file' },
];

/** What SPHERE checks when a pricing or a version is uploaded, in the order it checks them. */
export const PRICING_SPHERE_CHECKS: CheckDefinition[] = [
  { id: 'upload', label: 'Upload to SPHERE', group: 'sphere' },
  { id: 'permission', label: 'Permission to publish', group: 'sphere' },
  { id: 'version', label: 'Version not published yet', group: 'sphere' },
  { id: 'data', label: 'Pricing data consistency', group: 'sphere' },
  { id: 'saved', label: 'Saved in SPHERE', group: 'sphere' },
];

export const ZIP_FILE_CHECK: CheckDefinition = { id: 'zip', label: 'ZIP file', group: 'file' };

/** What SPHERE checks when a collection is created from a ZIP. */
export const COLLECTION_ZIP_SPHERE_CHECKS: CheckDefinition[] = [
  { id: 'upload', label: 'Upload to SPHERE', group: 'sphere' },
  { id: 'permission', label: 'Permission to create collections', group: 'sphere' },
  { id: 'collection', label: 'Collection created', group: 'sphere' },
  { id: 'pricings', label: 'Pricings of the ZIP added', group: 'sphere' },
];

/** The size SPHERE accepts for a ZIP (the limit of `handleCollectionUpload`). */
export const MAX_ZIP_BYTES = 2 * 1024 * 1024;

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error ?? '');
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const sizeOf = (value: unknown) => (isPlainObject(value) ? Object.keys(value).length : 0);

const countOf = (count: number, singular: string, plural: string) =>
  count === 0 ? 'None' : `${count} ${count === 1 ? singular : plural}`;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ------------------------------------------------------------------ file

export interface PricingYamlReport {
  /** One result per `PRICING_FILE_CHECKS`, in the same order. */
  results: CheckResult[];
  /** What `retrievePricingFromYaml` returned, or null when it refused the text. */
  pricing: Pricing | null;
  /** Its error, word for word, as the upload forms always showed it. */
  error: string | null;
}

/**
 * Each section stage parses the document as it would be with the later
 * sections left out. pricing4ts reads the sections in this order and each one
 * only refers to earlier ones, so the first stage that fails is the section
 * where the whole document stops.
 */
const SECTION_STAGES: { id: string; keep: string[] }[] = [
  { id: 'general', keep: [] },
  { id: 'features', keep: ['features'] },
  { id: 'usageLimits', keep: ['features', 'usageLimits'] },
  { id: 'plans', keep: ['features', 'usageLimits', 'plans'] },
];

function stageOf(document: Record<string, unknown>, keep: string[]): Record<string, unknown> {
  return {
    ...document,
    features: keep.includes('features') ? document.features : {},
    usageLimits: keep.includes('usageLimits') ? document.usageLimits : null,
    plans: keep.includes('plans') ? document.plans : null,
    addOns: null,
  };
}

function parses(document: Record<string, unknown>): boolean {
  let text: string;
  try {
    text = jsYaml.dump(document, { skipInvalid: true });
  } catch {
    // Nothing to tell from this stage: the whole document decides.
    return true;
  }
  try {
    retrievePricingFromYaml(text);
    return true;
  } catch {
    return false;
  }
}

function detailsOf(document: Record<string, unknown>, pricing: Pricing | null): Record<string, string | undefined> {
  const name = pricing?.saasName ?? (typeof document.saasName === 'string' ? document.saasName : undefined);
  const version = pricing?.version ?? (document.version != null ? String(document.version) : undefined);
  const currency = pricing?.currency ?? (typeof document.currency === 'string' ? document.currency : undefined);
  return {
    general: [name, version, currency].filter(Boolean).join(' · ') || undefined,
    features: countOf(sizeOf(document.features), 'feature', 'features'),
    usageLimits: countOf(sizeOf(document.usageLimits), 'usage limit', 'usage limits'),
    plans: countOf(sizeOf(document.plans), 'plan', 'plans'),
    addOns: countOf(sizeOf(document.addOns), 'add-on', 'add-ons'),
  };
}

const EMPTY_DOCUMENT = 'The file is empty. A pricing needs fields such as saasName, version, features and plans.';
const NOT_A_MAP =
  'A pricing must be a map of fields (saasName, version, features, plans…) at the root of the document.';

/** Where `retrievePricingFromYaml` refused the text: the check that fails, and why. */
function locateFailure(text: string, error: string): { id: string; message: string; document?: Record<string, unknown> } {
  let document: unknown;
  try {
    document = jsYaml.load(text);
  } catch (yamlError) {
    return { id: 'syntax', message: error || errorMessage(yamlError) };
  }
  if (document === undefined || document === null || (typeof document === 'string' && document.trim() === '')) {
    return { id: 'document', message: EMPTY_DOCUMENT };
  }
  if (!isPlainObject(document)) return { id: 'document', message: NOT_A_MAP };
  const failed = SECTION_STAGES.find(stage => !parses(stageOf(document, stage.keep)));
  return { id: failed?.id ?? 'addOns', message: error, document };
}

/**
 * Checks a Pricing2Yaml text as the upload forms do. Whether it passes is
 * exactly whether `retrievePricingFromYaml` accepts it; the results say which
 * part of the file stopped it.
 */
export function checkPricingYaml(text: string): PricingYamlReport {
  let pricing: Pricing | null = null;
  let error: string | null = null;
  try {
    pricing = retrievePricingFromYaml(text);
  } catch (parseError) {
    error = errorMessage(parseError) || 'The file is not a valid Pricing2Yaml file.';
  }

  if (pricing) {
    let document: Record<string, unknown> = {};
    try {
      const loaded = jsYaml.load(text);
      if (isPlainObject(loaded)) document = loaded;
    } catch {
      // Accepted by pricing4ts: only the details would come from the document.
    }
    const details = detailsOf(document, pricing);
    return {
      pricing,
      error: null,
      results: PRICING_FILE_CHECKS.map(check => ({ id: check.id, status: 'passed', detail: details[check.id] })),
    };
  }

  const failure = locateFailure(text, error!);
  const details = failure.document ? detailsOf(failure.document, null) : {};
  const failedAt = PRICING_FILE_CHECKS.findIndex(check => check.id === failure.id);
  return {
    pricing: null,
    error,
    results: PRICING_FILE_CHECKS.map((check, index) =>
      index < failedAt
        ? { id: check.id, status: 'passed', detail: details[check.id] }
        : index === failedAt
          ? { id: check.id, status: 'failed', message: failure.message }
          : { id: check.id, status: 'skipped' }
    ),
  };
}

export function checkZipFile(file: { name: string; size: number }): CheckResult {
  if (!file.name.toLowerCase().endsWith('.zip')) {
    return { id: ZIP_FILE_CHECK.id, status: 'failed', message: `${file.name} is not a .zip file.` };
  }
  if (file.size > MAX_ZIP_BYTES) {
    return {
      id: ZIP_FILE_CHECK.id,
      status: 'failed',
      message: `The ZIP is ${formatBytes(file.size)} and SPHERE accepts up to ${formatBytes(MAX_ZIP_BYTES)}.`,
    };
  }
  return { id: ZIP_FILE_CHECK.id, status: 'passed', detail: formatBytes(file.size) };
}

// ---------------------------------------------------------------- SPHERE

/** A refused upload: the HTTP status SPHERE answered (none when it was not reached) and its error. */
export interface UploadFailure {
  status?: number;
  message: string;
  pricingIssues?: { path: string; message: string }[];
}

export function uploadFailureOf(error: unknown): UploadFailure {
  const failure = error as { status?: unknown; pricingIssues?: unknown } | null;
  const status = failure?.status;
  const pricingIssues = Array.isArray(failure?.pricingIssues) ? failure.pricingIssues : undefined;
  return { status: typeof status === 'number' ? status : undefined, message: errorMessage(error), ...(pricingIssues && { pricingIssues }) };
}

/** SPHERE's errors start with their kind ("CONFLICT: …"), which the status already tells. */
export function cleanSphereMessage(message: string): string {
  return message.replace(/^(CONFLICT|INVALID DATA|PERMISSION ERROR|NOT FOUND|ERROR):\s*/i, '').trim();
}

function sphereMessage(failure: UploadFailure): string {
  if (failure.status === undefined) {
    return `SPHERE could not be reached${failure.message ? ` (${failure.message})` : ''}. Check your connection and try again.`;
  }
  return cleanSphereMessage(failure.message) || `SPHERE did not accept the upload (HTTP ${failure.status}).`;
}

/**
 * The results of `order` from SPHERE's answer. A status that names the
 * failing check (403, 409) proves the checks SPHERE makes before it; any other
 * error leaves them unconfirmed.
 */
function sphereResults(order: string[], failure: UploadFailure | null, failedId: (status?: number) => string, proving: number[]): CheckResult[] {
  if (!failure) return order.map(id => ({ id, status: 'passed' }));
  const failed = failedId(failure.status);
  const at = order.indexOf(failed);
  const proven = failure.status !== undefined && proving.includes(failure.status);
  return order.map((id, index) => {
    if (index < at) return { id, status: id === 'upload' || proven ? 'passed' : 'skipped' };
    if (index === at) return { id, status: 'failed', message: sphereMessage(failure) };
    return { id, status: 'skipped' };
  });
}

/** SPHERE's checks of a pricing upload, read from its answer (`null` when it was accepted). */
export function pricingSphereResults(failure: UploadFailure | null): CheckResult[] {
  if (failure?.status === 422 && failure.pricingIssues?.length) {
    const items = failure.pricingIssues.map(issue => ({ name: issue.path, message: issue.message }));
    return PRICING_SPHERE_CHECKS.map(({ id }) => id === 'data'
      ? { id, status: 'failed', message: 'Correct the pricing data and publish again.', items }
      : { id, status: id === 'saved' ? 'skipped' : 'passed' });
  }
  return sphereResults(
    PRICING_SPHERE_CHECKS.map(check => check.id),
    failure,
    status =>
      status === undefined ? 'upload' : status === 401 || status === 403 ? 'permission' : status === 409 ? 'version' : 'saved',
    [401, 403, 409]
  );
}

export interface BulkPricingError {
  name: string;
  error?: unknown;
}

/** SPHERE's checks of a collection ZIP, read from its answer. */
export function collectionZipSphereResults(
  failure: UploadFailure | null,
  pricingsWithErrors: BulkPricingError[] = [],
  stopped?: string
): CheckResult[] {
  const results = sphereResults(
    COLLECTION_ZIP_SPHERE_CHECKS.map(check => check.id),
    failure,
    status =>
      status === undefined ? 'upload' : status === 401 || status === 403 ? 'permission' : 'collection',
    // A clash with an existing collection is found after the permission check.
    [401, 403, 409]
  );
  if (failure) return results;
  const pricings = results.find(result => result.id === 'pricings')!;
  const items = pricingsWithErrors.map(pricing => ({
    name: pricing.name,
    // Older APIs sent the error object, which reaches the browser as `{}`.
    message: typeof pricing.error === 'string' && pricing.error ? pricing.error : undefined,
  }));
  if (stopped) {
    pricings.status = 'failed';
    pricings.message = `The upload stopped: ${cleanSphereMessage(stopped)}`;
    pricings.items = items;
    return results;
  }
  if (pricingsWithErrors.length === 0) {
    pricings.detail = 'Every pricing was added';
    return results;
  }
  pricings.status = 'warning';
  pricings.message = `${pricingsWithErrors.length} ${pricingsWithErrors.length === 1 ? 'pricing' : 'pricings'} of the ZIP could not be added.`;
  pricings.items = items;
  return results;
}
