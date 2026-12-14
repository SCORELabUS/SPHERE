# Compressed pricing files

SPHERE stores the pricing YAML files that users write (uploads, new versions,
editor publishes, collection ZIPs, forks, ORBIT) compressed with gzip, next to
the path the database keeps. Nothing about the infrastructure or the disk
changes: the files stay in `public/` on the same volume, and every reader gets
exactly the text it got before.

## Options measured

The options were measured on real files with Node's `zlib`, at the highest
level of each format. Savings on disk count whole 4 KiB blocks, because ext4
and NTFS allocate blocks, not bytes.

Datasets:

- **A**: the repository's `api/public/static/pricings`, 166 distinct files,
  with a median of 10.3 KB.
- **B**: the versions the development database references, 181 distinct
  files, with a median of 9.4 KB.
- **C**: B restricted to `uploaded/` and `collections/`, which are what gets
  compressed: 20 distinct files, with a median of 4.15 KB.
- **D**: every YAML on a local disk full of test leftovers, 19,610 files,
  most of them 4.2 KB.

| Option | Bytes saved (B) | Disk saved (A / B / C / D) | CPU per MB (compress / decompress) | Risk |
| --- | --- | --- | --- | --- |
| **gzip -9 per file (chosen)** | 83.3% | **67.8 / 67.0 / 63.8 / 50.2%** | 22 ms / 4 ms | Low (see below) |
| brotli q11 per file | 86.5% | 70.5 / 69.6 / 66.7 / 50.2% | 1,115 ms / 9 ms | Low, but no checksum in the format |
| zstd -19 per file | 83.6% | 68.2 / 67.3 / 63.8 / 50.2% | 429 ms | Not available: production runs Node 21.1, and `zlib.zstd*` needs Node ≥ 22.15 |
| Shared dictionary (32 KB) | 88.4% | 70.8 / 70.0 / 66.7 / 50.2% | about gzip's | Medium-high: every file needs the same dictionary forever, and losing or changing it loses them all |
| Dedup by content hash | 4.7% | 0.2 / 5.1 / 8.7 / 0.4% | hashing | Medium: reference counting on every delete, and a content-addressed store |
| Dedup + gzip | 84.1% | 68.0 / 69.3 / 68.1 / 50.5% | as gzip | As dedup, for 0–4 points over gzip |
| Deltas against the previous version | 92.6% | 70.8 / 68.9 / 63.8 / 50.2% | as deflate | High: reading a version needs its whole chain, and one lost link breaks the rest |

Measured once per file on a development machine (Node 24, which has zstd).

What the table shows: gzip already makes most pricings fit in one or two
blocks. The cleverer options shave more bytes, but rarely free another block.
On disk they win 0–4 points over gzip, for much more risk. The dataset of
4.2 KB files shows the limit of all of them: two blocks become one (50%), and a
file of 4 KiB or less takes one block whatever is done to it.

## Why gzip

- **It reaches the target.** It saves 64–68% of the disk taken by real
  pricings, and 50% for small files.
- **It is lossless and checked.** Every gzip member carries a CRC-32 and its
  length. On top of that, SPHERE reads each written copy back and compares it
  byte for byte before it removes a plain file.
- **Each file stands alone.** A damaged file loses only itself: there is no
  dictionary, no chain and no reference count.
- **It is built in and fast.** It needs no new dependency, and Node's `zlib`
  compresses at about 22 ms per MB.
- **It is standard.** `zcat` and `gunzip -k` read the files without SPHERE,
  and browsers take the stored bytes as they are (`Content-Encoding: gzip`).
- **It is undoable.** The script below writes every file back plain.

Brotli would add 2–3 points for 50 times the CPU on every upload. The
content-hash dedup of the `prototype/pricing-file-storage` branch can still
come later: it would store `<hash>.yml.gz`.

## How it works

### Storage

A file is stored as `<stored path>.gz`, for example
`static/pricings/uploaded/<org>/<pricing>/1.0.yml.gz`. The `yaml` field in
MongoDB never changes.

Only the folders users write to are compressed: `static/pricings/uploaded/` and
the collections folder. The datasets shipped with SPHERE stay plain.

### Writing

`finalizePricingFile` (`api/src/main/utils/pricing-files.ts`) runs once a new
version's file is final, after it has been upgraded, stamped and renamed. The
upload has already been parsed from the plain file at that point. It works in
these steps:

1. Compress the file in memory, and check that it decompresses to the same
   bytes.
2. Write the result to a `.partial` file and fsync it.
3. Read the `.partial` file back and compare it again.
4. Rename it to `.gz`.
5. Set the plain file aside, compare it with what was compressed, and only then
   delete it. If it changed in the meantime, it is put back and the compressed
   copy is dropped.

Operations on one file are serialized inside the process.

When compression fails or is turned off, the version stays plain, and any stale
`.gz` of that path is removed. `finalizePricingFile` never fails an upload.

### Reading

`readPricingFile` and `readPricingText` read the compressed copy first, then
the plain file, and retry once if the file changes while being read:

- A compressed copy that cannot be decompressed falls back to the plain file.
- Decompression stops at 32 MiB, against gzip bombs.

Every reader uses them: the configuration space, forks, renames, permanent
links, anonymous links, collection ZIP downloads, ORBIT and the datasheet's
api-product check. YAML is always parsed from text (`parsePricingKeepingCustom`),
never with pricing4ts's `retrievePricingFromPath`, which rewrites files in an
older syntax in place.

### Serving

`/static/...yml` is still answered at the plain path, with the same access
checks:

- A client that accepts gzip gets the stored bytes with `Content-Encoding: gzip`.
- Any other client gets the decompressed text.

Responses carry `Vary: Accept-Encoding`, a weak ETag and 304 answers. A `.gz`
or `.partial` name is never served by itself. nginx proxies `/static` to the
API, so every client goes through this.

### Turning it off

With `PRICING_FILE_COMPRESSION=off` (also `false`, `0`, `none` or `no`), new
versions are stored plain. Compressed files are still read.

## Converting existing files

`api/scripts/compress-pricing-files.ts` compresses the files stored before
this change. It is a dry run unless `--apply` is given. Run it from `api/`:

```bash
npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts                    # dry run: what would change, saving in bytes and blocks
npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --apply            # compress
npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --restore          # dry run of the undo
npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --restore --apply  # write every file back plain
```

What the script does:

- **Choosing files.** It takes the files of stored versions (one per path)
  under the compressed folders. Each file is examined again right before it is
  compressed.
- **Removing originals.** A plain file is removed only once its compressed copy
  has been read back from disk and decompressed to exactly the same bytes.
- **Skipping recent files.** Files changed in the last 10 minutes
  (`--min-age-minutes`) are left for a later run.
- **Re-running.** Running it again is safe.
- **Reporting.** Missing files, files whose two forms differ, and paths outside
  the pricing folders are listed and never touched.
- **Cleaning up.** `.partial` leftovers older than an hour are removed.

To restore, set `PRICING_FILE_COMPRESSION=off` in the API first, or new versions
will keep being compressed.

In production the API image has `src/main` and `tsx`, but not `scripts/`.
Copy the script in, and run it where the files are (the `sphere-statics`
volume):

```bash
docker cp api/scripts/compress-pricing-files.ts sphere-server:/usr/src/server/scripts/
docker exec -w /usr/src/server sphere-server npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts
```

Back up the volume before `--apply`, as with any change to stored files.

The 32 MiB limit caps gzip output. Larger YAML files stay plain and remain readable by the pricing services. Collection ZIP imports use a new directory per upload and skip reserved gzip and partial files before writing any entries.
