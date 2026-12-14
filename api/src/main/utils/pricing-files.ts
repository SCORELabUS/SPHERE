import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { randomUUID } from 'crypto';
import { promisify } from 'util';
import { sanitizePathSegment } from './path-utils';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

/**
 * Pricing files may be stored compressed. A version keeps the path of its YAML
 * file (`static/pricings/uploaded/<org>/<slug>/1.0.yml`); its bytes are then in
 * a gzip file next to it with this suffix (`1.0.yml.gz`), and the plain file is
 * gone. Every read goes through this module and gives back the same bytes
 * either way, so a stored path never changes and older files keep working.
 */
export const COMPRESSED_SUFFIX = '.gz';

/** The maximum uncompressed size for gzip copies when a reader sets no smaller limit. */
export const MAX_STORED_PRICING_BYTES = 32 * 1024 * 1024;

const PRICING_NAME = /\.ya?ml$/i;
const COMPRESSED_NAME = /\.ya?ml\.gz$/i;
/** Files being written or set aside (`<file>.<uuid>.partial`). */
const PARTIAL_NAME = /\.partial$/i;

/**
 * Raised when a stored pricing is larger than a read allows. It reads like a
 * missing file (`NOT FOUND`) for every caller that does not tell them apart.
 */
export class PricingFileTooLargeError extends Error {
  constructor() {
    super('NOT FOUND: Pricing file not found');
  }
}

/** The folder the stored paths of pricing files are relative to. */
function staticsFolder(): string {
  return path.resolve(process.env.SERVER_STATICS_FOLDER || 'public/');
}

function collectionsFolder(): string {
  return path.resolve(staticsFolder(), process.env.COLLECTIONS_FOLDER || 'static/collections');
}

/**
 * The folders pricing files are stored in: uploads, forks and the seeded
 * datasets under `static/pricings`, and ZIP uploads under the collections
 * folder.
 */
function pricingFolders(): string[] {
  return [path.resolve(staticsFolder(), 'static', 'pricings'), collectionsFolder()];
}

/**
 * The folders whose pricing files SPHERE compresses: what users write (uploads,
 * the editor, forks, ORBIT, ZIP uploads). The datasets that ship with SPHERE
 * (`originalDataset`, `templates`...) stay as git has them.
 */
function compressedFolders(): string[] {
  return [path.resolve(staticsFolder(), 'static', 'pricings', 'uploaded'), collectionsFolder()];
}

function isInside(file: string, folder: string): boolean {
  return file.startsWith(folder + path.sep);
}

/**
 * Whether SPHERE writes the pricing files it stores compressed. On unless
 * `PRICING_FILE_COMPRESSION` is `off` (or `false`, `0`, `none`, `no`), which
 * writes them plain again; compressed files are read either way, and
 * `scripts/compress-pricing-files.ts --restore` writes them back plain.
 */
export function pricingFileCompressionEnabled(): boolean {
  const value = (process.env.PRICING_FILE_COMPRESSION ?? '').trim().toLowerCase();
  return !['off', 'false', '0', 'none', 'no'].includes(value);
}

/**
 * Names only this module writes: the compressed copy of a YAML file and files
 * being written. They are never served, uploaded or read as a pricing.
 */
export function isInternalPricingFileName(name: string): boolean {
  return COMPRESSED_NAME.test(name) || PARTIAL_NAME.test(name);
}

/** Whether SPHERE stores this pricing file (an absolute path) compressed. */
export function isCompressiblePricingFile(absolute: string): boolean {
  return PRICING_NAME.test(absolute) && compressedFolders().some(folder => isInside(absolute, folder));
}

/**
 * The absolute path of a pricing file whose path the database stores
 * (`static/pricings/...` or `static/collections/...`), or null when it does
 * not land inside one of the folders pricing files live in. Symbolic links are
 * followed for whatever already exists, so a link cannot lead out either.
 * Every path the server builds from a stored `yaml` goes through here before
 * it is read, copied or written. The file may only exist compressed: read it
 * with `readPricingFile`/`readPricingText`, never directly.
 */
export function resolvePricingFile(stored: unknown): string | null {
  if (typeof stored !== 'string' || !stored.trim() || stored.includes('\0') || stored.includes('\\')) return null;
  const absolute = path.resolve(staticsFolder(), stored);
  const folders = pricingFolders();
  const folder = folders.find(candidate => isInside(absolute, candidate));
  if (!folder) return null;

  let existing = absolute;
  while (!fs.existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing);
  try {
    const real = fs.realpathSync(existing);
    const realFolder = fs.existsSync(folder) ? fs.realpathSync(folder) : folder;
    if (real !== realFolder && !isInside(real, realFolder)) return null;
  } catch {
    return null;
  }
  return absolute;
}

/** Like `resolvePricingFile`, but throws NOT FOUND instead of answering null. */
export function requirePricingFile(stored: unknown): string {
  const file = resolvePricingFile(stored);
  if (!file) throw new Error('NOT FOUND: Pricing file not found');
  return file;
}

/**
 * Writes a pricing file the server made (the merge of a pull request) where
 * uploads go, `static/pricings/uploaded/<organization>/<pricing>`, under a name
 * no other write can take: a UUID, and `wx` refuses a file that already exists.
 * Returns its absolute path.
 */
export function writeUploadedPricingFile(
  organizationId: string,
  pricingSlug: string,
  version: string,
  content: string,
  tag: string
): string {
  const relative = [
    'static',
    'pricings',
    'uploaded',
    sanitizePathSegment(organizationId, 'unknown-organization'),
    sanitizePathSegment(pricingSlug, 'unknown-saas'),
    `${sanitizePathSegment(version, '0.0.0')}-${tag}-${Date.now()}-${randomUUID()}.yml`,
  ].join('/');
  const file = requirePricingFile(relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const descriptor = fs.openSync(file, 'wx');
  try {
    try {
      fs.writeFileSync(descriptor, content, 'utf8');
    } finally {
      fs.closeSync(descriptor);
    }
  } catch (error) {
    try {
      fs.rmSync(file, { force: true });
    } catch (cleanupError) {
      console.error('[Pricing files] Could not remove an incomplete pull request file', cleanupError);
    }
    throw error;
  }
  return file;
}

type RawRead = { bytes: Buffer; mtimeMs: number } | 'missing' | 'too-large';

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'ELOOP';
}

/**
 * The bytes of a regular file of at most `maxBytes`, read through one handle
 * so the checks and the read see the same file. `noFollow` refuses a symbolic
 * link in the last component (compressed copies are never links).
 */
async function readRegularFile(file: string, maxBytes: number, noFollow = false): Promise<RawRead> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (noFollow ? fs.constants.O_NOFOLLOW ?? 0 : 0));
  } catch (error) {
    if (isMissing(error)) return 'missing';
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return 'missing';
    if (stat.size > maxBytes) return 'too-large';
    return { bytes: await handle.readFile(), mtimeMs: stat.mtimeMs };
  } finally {
    await handle.close();
  }
}

function isOutputTooLarge(error: unknown): boolean {
  return error instanceof RangeError || (error as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE';
}

/** Decompresses at most `maxBytes`; a larger result is refused before it is built. */
export function decompressPricingBytes(packed: Buffer, maxBytes = MAX_STORED_PRICING_BYTES): Promise<Buffer> {
  return gunzipAsync(packed, { maxOutputLength: Math.max(1, maxBytes) });
}

type StoredRead = { bytes: Buffer; compressed: boolean } | 'missing' | 'too-large';

/**
 * The bytes stored for a pricing file: its compressed copy first, then the
 * plain file. A compressed copy that cannot be decompressed falls back to the
 * plain file when there is one. Compressing and restoring write the new form
 * before they remove the old one, so one of them is always there; a read that
 * finds neither (it looked in between) looks once more.
 */
async function readStored(absolute: string, maxBytes: number, plainMaxBytes: number): Promise<StoredRead> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (PRICING_NAME.test(absolute)) {
      // A compressed text is smaller than the text, but for a few bytes of header.
      const packed = await readRegularFile(absolute + COMPRESSED_SUFFIX, maxBytes + 1024, true);
      if (packed === 'too-large') return 'too-large';
      if (packed !== 'missing') {
        try {
          return { bytes: await decompressPricingBytes(packed.bytes, maxBytes), compressed: true };
        } catch (error) {
          if (isOutputTooLarge(error)) return 'too-large';
          console.error(`[Pricing files] Unreadable compressed copy of ${absolute}: ${(error as Error).message}`);
        }
      }
    }
    const plain = await readRegularFile(absolute, plainMaxBytes);
    if (plain === 'too-large') return 'too-large';
    if (plain !== 'missing') return { bytes: plain.bytes, compressed: false };
  }
  return 'missing';
}

/**
 * The bytes of a pricing file whose path the database stores, read only when
 * it lands inside the pricing folders (`resolvePricingFile`). An explicit
 * `maxBytes` applies to both forms. By default, only gzip output is capped,
 * since larger YAML files stay plain and were already accepted by SPHERE.
 * Throws NOT FOUND otherwise (`PricingFileTooLargeError` when it is too large).
 */
export async function readPricingFile(stored: unknown, maxBytes?: number): Promise<Buffer> {
  const file = requirePricingFile(stored);
  const read = await readStored(file, maxBytes ?? MAX_STORED_PRICING_BYTES, maxBytes ?? Infinity);
  if (read === 'too-large') throw new PricingFileTooLargeError();
  if (read === 'missing') throw new Error('NOT FOUND: Pricing file not found');
  return read.bytes;
}

/** The text of a stored pricing file, as `readPricingFile` reads it. */
export async function readPricingText(stored: unknown, maxBytes?: number): Promise<string> {
  return (await readPricingFile(stored, maxBytes)).toString('utf8');
}

/**
 * The compressed copy of a pricing file (an absolute path from
 * `resolvePricingFile`), to serve it as it is, or null when it has none.
 */
export async function readCompressedPricingFile(absolute: string, maxBytes = MAX_STORED_PRICING_BYTES): Promise<{ bytes: Buffer; mtimeMs: number } | null> {
  if (!PRICING_NAME.test(absolute)) return null;
  const packed = await readRegularFile(absolute + COMPRESSED_SUFFIX, maxBytes, true);
  return packed === 'missing' || packed === 'too-large' ? null : packed;
}

// ---------------------------------------------------------------------------
// Writing

/**
 * Operations that write one pricing file (compress, restore, replace) take
 * turns, so two of them never interleave on the same file in this process.
 * The conversion script runs in another process: it only touches files that
 * have not changed for a while, and every operation checks again, after
 * setting a file aside, that it still holds what was verified before removing it.
 */
const tails = new Map<string, Promise<void>>();

async function withFileLock<T>(absolute: string, operation: () => Promise<T>): Promise<T> {
  const key = process.platform === 'win32' || process.platform === 'darwin' ? absolute.toLowerCase() : absolute;
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const turn = new Promise<void>(resolve => { release = resolve; });
  const tail = previous.then(() => turn);
  tails.set(key, tail);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

function partialName(target: string): string {
  return `${target}.${randomUUID()}.partial`;
}

async function removeIfPresent(file: string): Promise<void> {
  await fs.promises.rm(file, { force: true });
}

/** Writes a new file under a temporary name, complete and flushed to disk; returns that name. */
async function writeDurably(target: string, bytes: Buffer): Promise<string> {
  const partial = partialName(target);
  const handle = await fs.promises.open(partial, 'wx');
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await removeIfPresent(partial);
    throw error;
  }
  await handle.close();
  return partial;
}

/** Puts back a file that was set aside, unless another file took its place meanwhile. */
async function putBack(aside: string, target: string): Promise<void> {
  try {
    await fs.promises.link(aside, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
  }
  await removeIfPresent(aside);
}

/**
 * Writes the compressed copy of `original` next to `absolute`. It replaces a
 * previous copy only once the copy on disk has been read back and decompressed
 * to exactly the same bytes. Removes nothing else.
 */
async function writeCompressedCopy(absolute: string, original: Buffer): Promise<number> {
  const packed = await gzipAsync(original, { level: 9 });
  if (!(await gunzipAsync(packed)).equals(original)) {
    throw new Error('The compressed copy does not decompress to the same bytes');
  }
  const target = absolute + COMPRESSED_SUFFIX;
  const partial = await writeDurably(target, packed);
  try {
    const written = await fs.promises.readFile(partial);
    if (!written.equals(packed) || !(await gunzipAsync(written)).equals(original)) {
      throw new Error('The compressed copy on disk does not decompress to the same bytes');
    }
    await fs.promises.rename(partial, target);
  } catch (error) {
    await removeIfPresent(partial);
    throw error;
  }
  return packed.length;
}

export type CompressResult =
  | { status: 'compressed'; plainBytes: number; compressedBytes: number }
  /** No plain file: already compressed, or not there at all. */
  | { status: 'missing' }
  /** The plain file changed while it was being compressed: it stays, the copy goes. */
  | { status: 'changed' }
  /** Changed more recently than the caller's `minAgeMs`: left alone. */
  | { status: 'recent' };

/**
 * Compresses a plain pricing file (an absolute path from `resolvePricingFile`)
 * and then removes the plain file: only once the compressed copy on disk has
 * been read back and decompressed byte for byte to the original, and only
 * while the plain file still holds those bytes. When it changed meanwhile, the
 * newer plain file stays and the copy goes.
 */
export async function compressPricingFile(absolute: string, options: { minAgeMs?: number } = {}): Promise<CompressResult> {
  return withFileLock(absolute, async () => {
    const original = await readRegularFile(absolute, MAX_STORED_PRICING_BYTES);
    if (original === 'missing') return { status: 'missing' };
    if (original === 'too-large') throw new Error(`Larger than ${MAX_STORED_PRICING_BYTES} bytes`);
    if (options.minAgeMs && Date.now() - original.mtimeMs < options.minAgeMs) return { status: 'recent' };

    const compressedBytes = await writeCompressedCopy(absolute, original.bytes);
    const done = { status: 'compressed' as const, plainBytes: original.bytes.length, compressedBytes };

    // Set aside before it is compared, so what is compared is exactly what goes.
    const aside = partialName(absolute);
    try {
      await fs.promises.rename(absolute, aside);
    } catch (error) {
      // Removed meanwhile: the copy holds the last bytes it had.
      if (isMissing(error)) return done;
      throw error;
    }
    if ((await fs.promises.readFile(aside)).equals(original.bytes)) {
      await removeIfPresent(aside);
      return done;
    }

    // Rewritten while it was compressed: the plain file is newer than the copy.
    await putBack(aside, absolute);
    await removeIfPresent(absolute + COMPRESSED_SUFFIX);
    return { status: 'changed' };
  });
}

export type RestoreResult =
  | { status: 'restored'; plainBytes: number; compressedBytes: number }
  /** No compressed copy. */
  | { status: 'missing' }
  /** The copy cannot be decompressed: left as it is. */
  | { status: 'unreadable'; error: string }
  /** A plain file with other bytes is there, or the copy changed meanwhile: both are left. */
  | { status: 'conflict' };

/**
 * The opposite of `compressPricingFile`: writes the plain file back from the
 * compressed copy and removes the copy only once the plain file on disk holds
 * exactly the decompressed bytes, and while the copy still holds what was read.
 */
export async function restorePricingFile(absolute: string): Promise<RestoreResult> {
  return withFileLock(absolute, async () => {
    const target = absolute + COMPRESSED_SUFFIX;
    const packed = await readRegularFile(target, MAX_STORED_PRICING_BYTES, true);
    if (packed === 'missing') return { status: 'missing' };
    if (packed === 'too-large') return { status: 'unreadable', error: `Larger than ${MAX_STORED_PRICING_BYTES} bytes` };
    let text: Buffer;
    try {
      text = await decompressPricingBytes(packed.bytes);
    } catch (error) {
      return { status: 'unreadable', error: (error as Error).message };
    }

    const existing = await readRegularFile(absolute, MAX_STORED_PRICING_BYTES);
    if (existing === 'missing') {
      const partial = await writeDurably(absolute, text);
      try {
        if (!(await fs.promises.readFile(partial)).equals(text)) throw new Error('The restored file does not hold the same bytes');
        // `link` never replaces a file that appeared meanwhile.
        await fs.promises.link(partial, absolute);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
      } finally {
        await removeIfPresent(partial);
      }
    }
    const now = await readRegularFile(absolute, MAX_STORED_PRICING_BYTES);
    if (now === 'missing' || now === 'too-large' || !now.bytes.equals(text)) return { status: 'conflict' };

    const aside = partialName(target);
    await fs.promises.rename(target, aside);
    if (!(await fs.promises.readFile(aside)).equals(packed.bytes)) {
      await putBack(aside, target);
      return { status: 'conflict' };
    }
    await removeIfPresent(aside);
    return { status: 'restored', plainBytes: text.length, compressedBytes: packed.bytes.length };
  });
}

/**
 * Replaces the text of a stored pricing file (renaming a pricing rewrites its
 * `saasName`): compressed where SPHERE compresses, plain elsewhere; the other
 * form is removed afterwards, so no older text is left to read.
 */
export async function writePricingText(stored: unknown, text: string): Promise<void> {
  const absolute = requirePricingFile(stored);
  const bytes = Buffer.from(text, 'utf8');
  await withFileLock(absolute, async () => {
    await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
    if (bytes.length <= MAX_STORED_PRICING_BYTES && pricingFileCompressionEnabled() && isCompressiblePricingFile(absolute)) {
      await writeCompressedCopy(absolute, bytes);
      await removeIfPresent(absolute);
      return;
    }
    const partial = await writeDurably(absolute, bytes);
    try {
      await fs.promises.rename(partial, absolute);
    } catch (error) {
      await removeIfPresent(partial);
      throw error;
    }
    if (PRICING_NAME.test(absolute)) await removeIfPresent(absolute + COMPRESSED_SUFFIX);
  });
}

/**
 * Called once the file of a new version is final (uploaded or copied, brought
 * to the latest syntax, stamped and named): the plain file just written is the
 * newest text of its path. It is compressed where SPHERE compresses; anywhere
 * else, or when compression is off or fails, a compressed copy left by an
 * earlier file of the same path is removed, so no read finds an older text.
 * Never throws: whatever fails leaves a plain file that reads as before.
 */
export async function finalizePricingFile(stored: unknown): Promise<'compressed' | 'plain' | 'missing'> {
  const absolute = resolvePricingFile(stored);
  if (!absolute) return 'missing';
  try {
    if (pricingFileCompressionEnabled() && isCompressiblePricingFile(absolute)) {
      const result = await compressPricingFile(absolute);
      if (result.status === 'compressed') return 'compressed';
      if (result.status === 'missing') return 'missing';
    }
  } catch (error) {
    console.error(`[Pricing files] Could not compress ${String(stored)}; it stays plain: ${(error as Error).message}`);
  }
  try {
    if (PRICING_NAME.test(absolute) && fs.existsSync(absolute)) {
      await withFileLock(absolute, () => removeIfPresent(absolute + COMPRESSED_SUFFIX));
    }
  } catch (error) {
    console.error(`[Pricing files] Could not remove the older compressed copy of ${String(stored)}: ${(error as Error).message}`);
  }
  return fs.existsSync(absolute) ? 'plain' : 'missing';
}
