import { Request, Response } from 'express';
import path from 'path';
import { decompressPricingBytes, readCompressedPricingFile, resolvePricingFile } from '../utils/pricing-files';

const PRICING_FILE = /\.ya?ml$/i;

/**
 * Serves a pricing YAML file stored compressed (`<file>.gz`, see
 * `utils/pricing-files.ts`) under the YAML file's own path: as stored, with
 * `Content-Encoding: gzip`, to a client that says it accepts gzip, and
 * decompressed to anyone else, so every client gets the same text. Answers
 * false when the file has no compressed copy: the plain file is then served as
 * before. `protectedStatic` calls it only once the request has been allowed.
 */
export async function sendCompressedPricing(req: Request, res: Response, relativePath: string): Promise<boolean> {
  if (!PRICING_FILE.test(relativePath)) return false;
  const absolute = resolvePricingFile(relativePath);
  if (!absolute) return false;
  const packed = await readCompressedPricingFile(absolute);
  if (!packed) return false;

  const acceptsGzip = typeof req.headers['accept-encoding'] === 'string' && req.acceptsEncodings('gzip') === 'gzip';
  let body = packed.bytes;
  if (!acceptsGzip) {
    try {
      body = await decompressPricingBytes(packed.bytes);
    } catch (error) {
      console.error(`Unreadable compressed pricing file ${relativePath}`, error);
      return false;
    }
  }

  res.vary('Accept-Encoding');
  // The same type the plain file is served with.
  res.type(path.extname(relativePath));
  res.setHeader('Last-Modified', new Date(packed.mtimeMs).toUTCString());
  res.setHeader('ETag', `W/"${packed.bytes.length.toString(16)}-${Math.floor(packed.mtimeMs).toString(16)}${acceptsGzip ? '-gzip' : ''}"`);
  if (acceptsGzip) res.setHeader('Content-Encoding', 'gzip');
  if (req.fresh) {
    res.status(304).end();
    return true;
  }
  res.setHeader('Content-Length', String(body.length));
  res.status(200);
  if (req.method === 'HEAD') res.end();
  else res.end(body);
  return true;
}
