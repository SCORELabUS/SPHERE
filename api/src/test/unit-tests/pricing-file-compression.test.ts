import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import {
  compressPricingFile,
  finalizePricingFile,
  isCompressiblePricingFile,
  isInternalPricingFileName,
  MAX_STORED_PRICING_BYTES,
  PricingFileTooLargeError,
  readPricingFile,
  readPricingText,
  restorePricingFile,
  writePricingText,
} from '../../main/utils/pricing-files';
import { sendCompressedPricing } from '../../main/middlewares/CompressedPricingFiles';

/**
 * Pricing files stored compressed (`<file>.yml.gz` next to where the plain file
 * was): reads give the same bytes either way, nothing plain is removed before
 * its compressed copy decompresses to exactly the same bytes, and the way back
 * restores them. No database: the stored paths are files in a temporary folder.
 */

/** Text that must survive byte for byte: a BOM, CRLF, accents, emoji, a NUL-free odd byte sequence. */
const TRICKY = Buffer.concat([
  Buffer.from([0xef, 0xbb, 0xbf]),
  Buffer.from('saasName: Café ☕\r\nversion: "1.0"\r\ncreatedAt: "2026-01-01"\r\n# 🚀 trailing spaces   \r\n', 'utf8'),
  Buffer.from([0xc3, 0x28, 0x0a]),
]);

const UPLOADED = 'static/pricings/uploaded/org/pricing/1.0.yml';
const SHIPPED = 'static/pricings/originalDataset/pricing/2024.yml';

let statics: string;
const previousStatics = process.env.SERVER_STATICS_FOLDER;
const previousCompression = process.env.PRICING_FILE_COMPRESSION;

const abs = (stored: string) => path.join(statics, ...stored.split('/'));
const write = (stored: string, bytes: Buffer | string) => {
  fs.mkdirSync(path.dirname(abs(stored)), { recursive: true });
  fs.writeFileSync(abs(stored), bytes);
};
const exists = (stored: string) => fs.existsSync(abs(stored));
const filesIn = (stored: string) => fs.readdirSync(path.dirname(abs(stored))).sort();

beforeEach(() => {
  statics = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-files-'));
  process.env.SERVER_STATICS_FOLDER = statics;
  delete process.env.PRICING_FILE_COMPRESSION;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.SERVER_STATICS_FOLDER = previousStatics;
  if (previousCompression === undefined) delete process.env.PRICING_FILE_COMPRESSION;
  else process.env.PRICING_FILE_COMPRESSION = previousCompression;
  fs.rmSync(statics, { recursive: true, force: true });
});

describe('names and folders', () => {
  it('reserves the compressed copy of a YAML file and files being written', () => {
    for (const name of ['1.0.yml.gz', 'a/B.YAML.GZ', '1.0.yml.0b1c.partial', 'x.yml.gz.abc.partial']) {
      expect(isInternalPricingFileName(name), name).toBe(true);
    }
    for (const name of ['1.0.yml', 'pricing.yaml', 'archive.gz', 'notes.txt', 'yml.gz.yml']) {
      expect(isInternalPricingFileName(name), name).toBe(false);
    }
  });

  it('compresses only YAML under uploaded/ and the collections folder, never the shipped datasets', () => {
    expect(isCompressiblePricingFile(abs(UPLOADED))).toBe(true);
    expect(isCompressiblePricingFile(abs('static/collections/org/col/a.yaml'))).toBe(true);
    expect(isCompressiblePricingFile(abs(SHIPPED))).toBe(false);
    expect(isCompressiblePricingFile(abs('static/pricings/templates/petclinic.yml'))).toBe(false);
    expect(isCompressiblePricingFile(abs('static/pricings/uploaded/org/notes.txt'))).toBe(false);
  });
});

describe('reading', () => {
  it('reads a plain file, a compressed one and one with both forms (the compressed one) the same way', async () => {
    write(UPLOADED, TRICKY);
    expect((await readPricingFile(UPLOADED, 1024)).equals(TRICKY)).toBe(true);

    expect(await compressPricingFile(abs(UPLOADED))).toMatchObject({ status: 'compressed' });
    expect(exists(UPLOADED)).toBe(false);
    expect((await readPricingFile(UPLOADED, 1024)).equals(TRICKY)).toBe(true);

    write(UPLOADED, 'saasName: older plain text\n');
    expect((await readPricingFile(UPLOADED, 1024)).equals(TRICKY)).toBe(true);
  });

  it('falls back to the plain file when the compressed copy cannot be decompressed', async () => {
    write(UPLOADED, 'saasName: plain\n');
    write(`${UPLOADED}.gz`, 'not gzip at all');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await readPricingText(UPLOADED)).toBe('saasName: plain\n');

    fs.rmSync(abs(UPLOADED));
    await expect(readPricingFile(UPLOADED, 1024)).rejects.toThrow('NOT FOUND');
  });

  it('keeps larger plain YAML readable unless the caller sets a limit', async () => {
    const text = '#'.repeat(MAX_STORED_PRICING_BYTES + 1);
    write(UPLOADED, text);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await finalizePricingFile(UPLOADED)).toBe('plain');
      expect((await readPricingText(UPLOADED)).length).toBe(text.length);
      await expect(readPricingText(UPLOADED, MAX_STORED_PRICING_BYTES)).rejects.toBeInstanceOf(PricingFileTooLargeError);
      await writePricingText(UPLOADED, text);
      expect(exists(`${UPLOADED}.gz`)).toBe(false);
      expect((await readPricingText(UPLOADED)).length).toBe(text.length);
    } finally {
      log.mockRestore();
    }
  });

  it('applies the limit to the decompressed text, so a small file that expands is refused', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(4 * 1024 * 1024, 'a'));
    expect(bomb.length).toBeLessThan(16 * 1024);
    write(`${UPLOADED}.gz`, bomb);

    await expect(readPricingFile(UPLOADED, 64 * 1024)).rejects.toBeInstanceOf(PricingFileTooLargeError);
    await expect(readPricingFile(UPLOADED, 64 * 1024)).rejects.toThrow('NOT FOUND');
    expect((await readPricingFile(UPLOADED, 8 * 1024 * 1024)).length).toBe(4 * 1024 * 1024);
  });

  it('keeps refusing paths outside the pricing folders, whatever is stored next to them', async () => {
    fs.writeFileSync(path.join(statics, 'secret.yml.gz'), zlib.gzipSync('secret'));
    await expect(readPricingFile('secret.yml', 1024)).rejects.toThrow('NOT FOUND');
    await expect(readPricingFile('static/pricings/../../secret.yml', 1024)).rejects.toThrow('NOT FOUND');
  });

  it('finds the file while it is being compressed (the plain file goes only after the copy is in place)', async () => {
    write(UPLOADED, TRICKY);
    const reads: Promise<Buffer>[] = [];
    const rename = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      reads.push(readPricingFile(UPLOADED, 1024));
      await rename(from, to);
      reads.push(readPricingFile(UPLOADED, 1024));
    });
    await compressPricingFile(abs(UPLOADED));
    reads.push(readPricingFile(UPLOADED, 1024));
    for (const read of await Promise.all(reads)) expect(read.equals(TRICKY)).toBe(true);
  });
});

describe('compressing', () => {
  it('writes a gzip file that decompresses byte for byte, and only then removes the plain file', async () => {
    write(UPLOADED, TRICKY);
    const result = await compressPricingFile(abs(UPLOADED));

    expect(result).toEqual({ status: 'compressed', plainBytes: TRICKY.length, compressedBytes: fs.statSync(abs(`${UPLOADED}.gz`)).size });
    expect(zlib.gunzipSync(fs.readFileSync(abs(`${UPLOADED}.gz`))).equals(TRICKY)).toBe(true);
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml.gz']);
  });

  it('keeps the plain file and leaves no copy when the copy on disk does not read back the same', async () => {
    write(UPLOADED, TRICKY);
    const readFile = fs.promises.readFile.bind(fs.promises);
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (file: any, options?: any) => {
      if (String(file).endsWith('.partial')) return Buffer.from('corrupted on the way to disk');
      return readFile(file, options);
    }) as typeof fs.promises.readFile);

    await expect(compressPricingFile(abs(UPLOADED))).rejects.toThrow('does not decompress to the same bytes');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
    expect(fs.readFileSync(abs(UPLOADED)).equals(TRICKY)).toBe(true);
  });

  it('keeps the plain file and drops the copy when the plain file changes while it is compressed', async () => {
    write(UPLOADED, TRICKY);
    const newer = Buffer.from('saasName: written meanwhile\n');
    const rename = fs.promises.rename.bind(fs.promises);
    let calls = 0;
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      // The first rename puts the copy in place; before the second sets the
      // plain file aside, another writer replaces it.
      if (++calls === 2) fs.writeFileSync(abs(UPLOADED), newer);
      await rename(from, to);
    });

    expect(await compressPricingFile(abs(UPLOADED))).toEqual({ status: 'changed' });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
    expect((await readPricingFile(UPLOADED, 1024)).equals(newer)).toBe(true);
  });

  it('leaves a recently changed file for a later run, and answers missing when there is no plain file', async () => {
    write(UPLOADED, TRICKY);
    expect(await compressPricingFile(abs(UPLOADED), { minAgeMs: 60_000 })).toEqual({ status: 'recent' });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);

    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(abs(UPLOADED), old, old);
    expect(await compressPricingFile(abs(UPLOADED), { minAgeMs: 60_000 })).toMatchObject({ status: 'compressed' });
    expect(await compressPricingFile(abs(UPLOADED))).toEqual({ status: 'missing' });
  });

  it('serializes two operations on the same file', async () => {
    write(UPLOADED, TRICKY);
    const [first, second] = await Promise.all([compressPricingFile(abs(UPLOADED)), compressPricingFile(abs(UPLOADED))]);
    expect([first.status, second.status].sort()).toEqual(['compressed', 'missing']);
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml.gz']);
  });
});

describe('restoring', () => {
  it('writes the plain file back byte for byte and removes the copy only then', async () => {
    write(UPLOADED, TRICKY);
    await compressPricingFile(abs(UPLOADED));

    const result = await restorePricingFile(abs(UPLOADED));
    expect(result).toMatchObject({ status: 'restored', plainBytes: TRICKY.length });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
    expect(fs.readFileSync(abs(UPLOADED)).equals(TRICKY)).toBe(true);
    expect(await restorePricingFile(abs(UPLOADED))).toEqual({ status: 'missing' });
  });

  it('removes a copy whose plain file already holds the same bytes, and leaves both when they differ', async () => {
    write(UPLOADED, TRICKY);
    write(`${UPLOADED}.gz`, zlib.gzipSync(TRICKY));
    expect(await restorePricingFile(abs(UPLOADED))).toMatchObject({ status: 'restored' });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);

    write(`${UPLOADED}.gz`, zlib.gzipSync('saasName: other\n'));
    expect(await restorePricingFile(abs(UPLOADED))).toEqual({ status: 'conflict' });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml', '1.0.yml.gz']);
  });

  it('leaves a copy that cannot be decompressed as it is', async () => {
    write(`${UPLOADED}.gz`, 'not gzip');
    expect(await restorePricingFile(abs(UPLOADED))).toMatchObject({ status: 'unreadable' });
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml.gz']);
  });
});

describe('writing', () => {
  it('replaces the text compressed under uploaded/ and plain in the shipped datasets, leaving one form', async () => {
    write(UPLOADED, 'saasName: before\n');
    await writePricingText(UPLOADED, 'saasName: after\n');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml.gz']);
    expect(await readPricingText(UPLOADED)).toBe('saasName: after\n');

    write(SHIPPED, 'saasName: before\n');
    write(`${SHIPPED}.gz`, zlib.gzipSync('saasName: stale\n'));
    await writePricingText(SHIPPED, 'saasName: after\n');
    expect(filesIn(SHIPPED)).toEqual(['2024.yml']);
    expect(fs.readFileSync(abs(SHIPPED), 'utf8')).toBe('saasName: after\n');
  });

  it('writes plain, removing the compressed copy, when compression is off', async () => {
    process.env.PRICING_FILE_COMPRESSION = 'off';
    write(UPLOADED, TRICKY);
    await compressPricingFile(abs(UPLOADED));
    await writePricingText(UPLOADED, 'saasName: after\n');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
    expect(await readPricingText(UPLOADED)).toBe('saasName: after\n');
  });
});

describe('finalizing a new version file', () => {
  it('compresses it under uploaded/, replacing an older copy of the same path', async () => {
    write(`${UPLOADED}.gz`, zlib.gzipSync('saasName: an older upload to the same path\n'));
    write(UPLOADED, TRICKY);
    expect(await finalizePricingFile(UPLOADED)).toBe('compressed');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml.gz']);
    expect((await readPricingFile(UPLOADED, 1024)).equals(TRICKY)).toBe(true);
  });

  it('keeps it plain, and drops an older copy, in the shipped datasets and when compression is off', async () => {
    write(SHIPPED, TRICKY);
    write(`${SHIPPED}.gz`, zlib.gzipSync('older'));
    expect(await finalizePricingFile(SHIPPED)).toBe('plain');
    expect(filesIn(SHIPPED)).toEqual(['2024.yml']);

    process.env.PRICING_FILE_COMPRESSION = 'off';
    write(UPLOADED, TRICKY);
    write(`${UPLOADED}.gz`, zlib.gzipSync('older'));
    expect(await finalizePricingFile(UPLOADED)).toBe('plain');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
  });

  it('never throws: when compressing fails the plain file stays and reads as the newest text', async () => {
    write(`${UPLOADED}.gz`, zlib.gzipSync('older'));
    write(UPLOADED, TRICKY);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, 'open').mockImplementation((async (file: any, ...rest: any[]) => {
      if (String(file).endsWith('.partial')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      return open(file, ...rest);
    }) as typeof fs.promises.open);

    expect(await finalizePricingFile(UPLOADED)).toBe('plain');
    expect(filesIn(UPLOADED)).toEqual(['1.0.yml']);
    expect((await readPricingFile(UPLOADED, 1024)).equals(TRICKY)).toBe(true);
    expect(await finalizePricingFile('static/../outside.yml')).toBe('missing');
  });
});

describe('serving a compressed file', () => {
  const appFor = (relativePath: string) => {
    const app = express();
    app.use(async (req, res, next) => {
      if (!(await sendCompressedPricing(req, res, relativePath))) res.status(404).send('plain');
      else return;
      next();
    });
    return app;
  };
  /** Exactly the headers given and the bytes sent (supertest adds Accept-Encoding and decodes gzip). */
  const raw = (app: express.Express, headers: Record<string, string>, method = 'GET') =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        const req = http.request({ host: '127.0.0.1', port, path: '/', method, headers }, res => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => server.close(() => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })));
        });
        req.on('error', error => server.close(() => reject(error)));
        req.end();
      });
    });

  it('sends it as stored to a client that accepts gzip, and decompressed to anyone else', async () => {
    write(UPLOADED, TRICKY);
    await compressPricingFile(abs(UPLOADED));
    const app = appFor(UPLOADED);

    const gzip = await raw(app, { 'Accept-Encoding': 'gzip, deflate, br' });
    expect(gzip.status).toBe(200);
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(gzip.headers['vary']).toMatch(/Accept-Encoding/i);
    expect(gzip.headers['content-type']).toMatch(/^text\/yaml/);
    expect(zlib.gunzipSync(gzip.body).equals(TRICKY)).toBe(true);

    for (const accept of [undefined, 'identity', 'gzip;q=0', 'br']) {
      const plain = await raw(app, accept ? { 'Accept-Encoding': accept } : {});
      expect(plain.status, String(accept)).toBe(200);
      expect(plain.headers['content-encoding'], String(accept)).toBeUndefined();
      expect(Number(plain.headers['content-length'])).toBe(TRICKY.length);
      expect((plain.body as Buffer).equals(TRICKY), String(accept)).toBe(true);
    }

    const head = await raw(app, { 'Accept-Encoding': 'gzip' }, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers['content-encoding']).toBe('gzip');
    expect(head.body.length).toBe(0);

    const again = await raw(app, { 'Accept-Encoding': 'gzip', 'If-None-Match': String(gzip.headers['etag']) });
    expect(again.status).toBe(304);
  });

  it('leaves a file without a compressed copy, and any non-YAML path, to the plain static handler', async () => {
    write(UPLOADED, TRICKY);
    expect((await raw(appFor(UPLOADED), { 'Accept-Encoding': 'gzip' })).status).toBe(404);
    write('static/pricings/uploaded/org/pricing/notes.txt.gz', zlib.gzipSync('x'));
    expect((await raw(appFor('static/pricings/uploaded/org/pricing/notes.txt'), {})).status).toBe(404);
  });
});
