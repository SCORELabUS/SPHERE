import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import PricingMongoose from '../repositories/mongoose/models/PricingMongoose';
import {
  COMPRESSED_SUFFIX,
  compressPricingFile,
  decompressPricingBytes,
  isCompressiblePricingFile,
  MAX_STORED_PRICING_BYTES,
  resolvePricingFile,
  restorePricingFile,
} from './pricing-files';

/**
 * Compressing the pricing files stored before SPHERE compressed them, and the
 * way back. `scripts/compress-pricing-files.ts` runs it: a dry run by default,
 * `--apply` to compress, `--restore` to write every compressed file back plain.
 * The rules of each file are those of `utils/pricing-files.ts`.
 */

/** Disk space is counted in blocks of this size, the usual one of ext4 and NTFS. */
export const DISK_BLOCK_BYTES = 4096;

/** Files changed more recently than this are left for a later run, by default. */
export const DEFAULT_MIN_AGE_MS = 10 * 60 * 1000;

/** `.partial` files older than this are what an interrupted write left. */
const LEFTOVER_AGE_MS = 60 * 60 * 1000;

export type FileState =
  /** Plain: it will be compressed. */
  | 'plain'
  /** Compressed already. */
  | 'compressed'
  /** Both forms with the same bytes (an interrupted run): the plain one goes. */
  | 'duplicate'
  /** Both forms with different bytes: left as they are, for a person to look at. */
  | 'conflict'
  /** A compressed copy that cannot be decompressed: left as it is. */
  | 'unreadable'
  /** Neither form exists. */
  | 'missing'
  /** Outside the folders SPHERE compresses (the datasets it ships): left plain. */
  | 'shipped'
  /** A stored path outside the pricing folders: never touched. */
  | 'outside';

export type PlannedFile = {
  stored: string;
  absolute: string | null;
  versions: number;
  state: FileState;
  plainBytes?: number;
  compressedBytes?: number;
};

export type CompressionPlan = {
  versions: number;
  files: PlannedFile[];
  leftovers: string[];
};

export function blocks(bytes: number): number {
  return Math.ceil(bytes / DISK_BLOCK_BYTES) * DISK_BLOCK_BYTES;
}

function readIfFile(file: string): Buffer | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_STORED_PRICING_BYTES) return null;
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

async function examine(stored: string, versions: number): Promise<PlannedFile> {
  const absolute = resolvePricingFile(stored);
  if (!absolute) return { stored, absolute: null, versions, state: 'outside' };
  const plain = readIfFile(absolute);
  const packed = readIfFile(absolute + COMPRESSED_SUFFIX);
  if (!isCompressiblePricingFile(absolute)) {
    return { stored, absolute, versions, state: plain || packed ? 'shipped' : 'missing', plainBytes: plain?.length };
  }
  if (!plain && !packed) return { stored, absolute, versions, state: 'missing' };

  let text: Buffer | null = null;
  if (packed) {
    try {
      text = await decompressPricingBytes(packed);
    } catch {
      return { stored, absolute, versions, state: 'unreadable', compressedBytes: packed.length };
    }
  }
  if (plain && text) {
    return { stored, absolute, versions, state: plain.equals(text) ? 'duplicate' : 'conflict', plainBytes: plain.length, compressedBytes: packed!.length };
  }
  if (text) return { stored, absolute, versions, state: 'compressed', plainBytes: text.length, compressedBytes: packed!.length };
  // An estimate: the same compression the run will apply.
  return { stored, absolute, versions, state: 'plain', plainBytes: plain!.length, compressedBytes: zlib.gzipSync(plain!, { level: 9 }).length };
}

/** `.partial` files older than an hour under the folders SPHERE compresses. */
function findLeftovers(): string[] {
  const now = Date.now();
  return walkCompressedFolders(name => /\.partial$/i.test(name))
    .filter(file => {
      try {
        return now - fs.statSync(file).mtimeMs > LEFTOVER_AGE_MS;
      } catch {
        return false;
      }
    });
}

function compressedFolders(): string[] {
  const statics = path.resolve(process.env.SERVER_STATICS_FOLDER || 'public/');
  return [
    path.resolve(statics, 'static', 'pricings', 'uploaded'),
    path.resolve(statics, process.env.COLLECTIONS_FOLDER || 'static/collections'),
  ];
}

function walkCompressedFolders(match: (name: string) => boolean): string[] {
  const found: string[] = [];
  const walk = (folder: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && match(entry.name)) found.push(file);
    }
  };
  compressedFolders().forEach(walk);
  return found;
}

/** What `--apply` would do with the file of every stored version. Changes nothing. */
export async function planCompression(): Promise<CompressionPlan> {
  const groups = await PricingMongoose.aggregate<{ _id: unknown; versions: number }>([
    { $group: { _id: '$yaml', versions: { $sum: 1 } } },
  ]);
  const files: PlannedFile[] = [];
  let versions = 0;
  for (const group of groups) {
    versions += group.versions;
    if (typeof group._id !== 'string') {
      files.push({ stored: String(group._id), absolute: null, versions: group.versions, state: 'outside' });
      continue;
    }
    files.push(await examine(group._id, group.versions));
  }
  files.sort((a, b) => a.stored.localeCompare(b.stored));
  return { versions, files, leftovers: findLeftovers() };
}

type Totals = { files: number; plainBytes: number; compressedBytes: number; plainBlocks: number; compressedBlocks: number };

function totals(files: PlannedFile[]): Totals {
  return files.reduce<Totals>((sum, file) => ({
    files: sum.files + 1,
    plainBytes: sum.plainBytes + (file.plainBytes ?? 0),
    compressedBytes: sum.compressedBytes + (file.compressedBytes ?? 0),
    plainBlocks: sum.plainBlocks + blocks(file.plainBytes ?? 0),
    compressedBlocks: sum.compressedBlocks + blocks(file.compressedBytes ?? 0),
  }), { files: 0, plainBytes: 0, compressedBytes: 0, plainBlocks: 0, compressedBlocks: 0 });
}

function percent(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${Math.round((1 - part / whole) * 1000) / 10}%`;
}

function kib(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function describeCompressionPlan(plan: CompressionPlan): string {
  const by = (state: FileState) => plan.files.filter(file => file.state === state);
  const pending = [...by('plain'), ...by('duplicate')];
  const toCompress = totals(by('plain'));
  const done = totals(by('compressed'));
  const lines = [
    `Versions: ${plan.versions}, in ${plan.files.length} distinct files.`,
    '',
    `To compress: ${toCompress.files} files, ${kib(toCompress.plainBytes)} -> ${kib(toCompress.compressedBytes)} ` +
      `(-${percent(toCompress.compressedBytes, toCompress.plainBytes)}); on ${DISK_BLOCK_BYTES}-byte blocks ` +
      `${kib(toCompress.plainBlocks)} -> ${kib(toCompress.compressedBlocks)} (-${percent(toCompress.compressedBlocks, toCompress.plainBlocks)}).`,
    `Already compressed: ${done.files} files (${kib(done.plainBytes)} of text in ${kib(done.compressedBytes)}).`,
    `Both forms with the same bytes (the plain one goes): ${by('duplicate').length}.`,
    `Left plain, shipped with SPHERE (outside uploaded/ and collections/): ${by('shipped').length}.`,
  ];
  const listed: Array<[FileState, string]> = [
    ['conflict', 'Both forms with different bytes (left as they are; the compressed one is what SPHERE reads)'],
    ['unreadable', 'Compressed copy that cannot be decompressed (left as it is)'],
    ['missing', 'No file (versions whose file is gone)'],
    ['outside', 'Stored path outside the pricing folders (never touched)'],
  ];
  for (const [state, title] of listed) {
    const files = by(state);
    lines.push(`${title}: ${files.length}`);
    files.slice(0, 50).forEach(file => lines.push(`  - ${file.stored} (${file.versions} version${file.versions === 1 ? '' : 's'})`));
    if (files.length > 50) lines.push(`  ... and ${files.length - 50} more`);
  }
  lines.push(`Leftovers of interrupted writes (.partial, older than an hour): ${plan.leftovers.length}.`);
  if (pending.length === 0) lines.push('', 'Nothing to compress.');
  return lines.join('\n');
}

export type CompressionOutcome = {
  compressed: number;
  plainBytes: number;
  compressedBytes: number;
  skipped: Array<{ stored: string; reason: string }>;
  failed: Array<{ stored: string; error: string }>;
  leftoversRemoved: number;
};

/**
 * Compresses the files the plan lists as plain or duplicate. Each one is
 * examined again right before, and `compressPricingFile` removes a plain file
 * only once its compressed copy decompresses to exactly its bytes. Files
 * changed in the last `minAgeMs` are skipped (a later run takes them). Safe to
 * run again: a compressed file is left as it is.
 */
export async function applyCompression(
  plan: CompressionPlan,
  options: { minAgeMs?: number; log?: (line: string) => void } = {}
): Promise<CompressionOutcome> {
  const log = options.log ?? (() => undefined);
  const outcome: CompressionOutcome = { compressed: 0, plainBytes: 0, compressedBytes: 0, skipped: [], failed: [], leftoversRemoved: 0 };
  for (const planned of plan.files) {
    if (planned.state !== 'plain' && planned.state !== 'duplicate') continue;
    try {
      const now = await examine(planned.stored, planned.versions);
      if (now.state !== 'plain' && now.state !== 'duplicate') {
        outcome.skipped.push({ stored: planned.stored, reason: `now ${now.state}` });
        continue;
      }
      const result = await compressPricingFile(now.absolute!, { minAgeMs: options.minAgeMs ?? DEFAULT_MIN_AGE_MS });
      if (result.status === 'compressed') {
        outcome.compressed++;
        outcome.plainBytes += result.plainBytes;
        outcome.compressedBytes += result.compressedBytes;
        log(`compressed ${planned.stored} (${result.plainBytes} -> ${result.compressedBytes} bytes)`);
      } else {
        outcome.skipped.push({ stored: planned.stored, reason: result.status === 'recent' ? 'changed recently' : result.status });
      }
    } catch (error) {
      outcome.failed.push({ stored: planned.stored, error: (error as Error).message });
      log(`could not compress ${planned.stored}: ${(error as Error).message}`);
    }
  }
  outcome.leftoversRemoved = removeLeftovers(plan.leftovers);
  return outcome;
}

function removeLeftovers(leftovers: string[]): number {
  let removed = 0;
  for (const file of leftovers) {
    try {
      fs.rmSync(file);
      removed++;
    } catch {
      // Gone already.
    }
  }
  return removed;
}

export type RestorePlan = { files: string[]; compressedBytes: number; leftovers: string[] };

/**
 * Every compressed pricing file under the folders SPHERE compresses, whether a
 * version still names it or not, for `--restore`: undoing leaves none behind.
 */
export function planRestore(): RestorePlan {
  const files = walkCompressedFolders(name => /\.ya?ml\.gz$/i.test(name)).sort();
  const compressedBytes = files.reduce((sum, file) => {
    try {
      return sum + fs.statSync(file).size;
    } catch {
      return sum;
    }
  }, 0);
  return { files, compressedBytes, leftovers: findLeftovers() };
}

export function describeRestorePlan(plan: RestorePlan): string {
  return [
    `Compressed pricing files to write back plain: ${plan.files.length} (${kib(plan.compressedBytes)} compressed).`,
    `Leftovers of interrupted writes (.partial, older than an hour): ${plan.leftovers.length}.`,
  ].join('\n');
}

export type RestoreOutcome = {
  restored: number;
  failed: Array<{ file: string; status: string }>;
  leftoversRemoved: number;
};

/**
 * Writes every compressed file of the plan back plain; `restorePricingFile`
 * removes a compressed copy only once the plain file on disk holds exactly its
 * bytes. A file whose plain form already differs is left as it is and listed.
 */
export async function applyRestore(plan: RestorePlan, options: { log?: (line: string) => void } = {}): Promise<RestoreOutcome> {
  const log = options.log ?? (() => undefined);
  const outcome: RestoreOutcome = { restored: 0, failed: [], leftoversRemoved: 0 };
  for (const file of plan.files) {
    const absolute = file.slice(0, -COMPRESSED_SUFFIX.length);
    try {
      const result = await restorePricingFile(absolute);
      if (result.status === 'restored') {
        outcome.restored++;
        log(`restored ${absolute}`);
      } else if (result.status !== 'missing') {
        outcome.failed.push({ file, status: result.status === 'unreadable' ? `unreadable: ${result.error}` : result.status });
        log(`left ${file}: ${result.status}`);
      }
    } catch (error) {
      outcome.failed.push({ file, status: (error as Error).message });
      log(`could not restore ${file}: ${(error as Error).message}`);
    }
  }
  outcome.leftoversRemoved = removeLeftovers(plan.leftovers);
  return outcome;
}
