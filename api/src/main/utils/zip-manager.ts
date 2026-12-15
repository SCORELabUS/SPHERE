import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import unzipper from 'unzipper';
import { isInternalPricingFileName } from './pricing-files';

/** Extract only supported pricing files into the collection's new import directory. */
export async function decompressZip(zipPath: string, destination: string): Promise<string[]> {
  const archive = await unzipper.Open.file(zipPath);
  const extracted: string[] = [];
  for (const entry of archive.files) {
    if (entry.type !== 'File') continue;
    // Reject ambiguous paths even on hosts that would treat some of these as literal names.
    const segments = entry.path.split('/');
    if (/[\\:\u0000]/.test(entry.path) || segments.some(segment => !segment || segment === '.' || segment === '..')) {
      throw new Error('INVALID DATA: The ZIP contains an invalid file path');
    }
    if (segments.some(isInternalPricingFileName) || !/\.ya?ml$/i.test(segments[segments.length - 1])) continue;

    const file = path.join(destination, ...segments);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await pipeline(entry.stream(), fs.createWriteStream(file, { flags: 'wx' }));
    extracted.push(file);
  }
  return extracted;
}
