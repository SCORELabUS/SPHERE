/**
 * Compresses the pricing files stored before SPHERE compressed them (see
 * `src/main/utils/pricing-files.ts` and `src/main/utils/pricing-file-conversion.ts`).
 *
 *   npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts                      # dry run (default)
 *   npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --apply              # compress
 *   npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --restore            # dry run of the undo
 *   npx tsx --tsconfig tsconfig.json scripts/compress-pricing-files.ts --restore --apply    # write them back plain
 *
 * Run from `api/` with the API's environment (`.env`: MONGO_*, DATABASE_*,
 * SERVER_STATICS_FOLDER, COLLECTIONS_FOLDER), or MONGO_URI / MONGODB_URI set,
 * on the machine (or container) whose `public/` holds the files. The dry run
 * changes nothing. `--apply` compresses the files of stored versions under
 * `static/pricings/uploaded/` and the collections folder; a plain file is
 * removed only once its compressed copy has been read back from disk and
 * decompressed to exactly the same bytes. Files changed in the last 10 minutes
 * (`--min-age-minutes`) are left for a later run, and running it again is safe.
 * `--restore --apply` writes every compressed file back plain the same way;
 * set `PRICING_FILE_COMPRESSION=off` in the API first, or new versions are
 * compressed again.
 */
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { getMongoDBConnectionURI } from '../src/main/config/mongoose';
import {
  applyCompression,
  applyRestore,
  DEFAULT_MIN_AGE_MS,
  describeCompressionPlan,
  describeRestorePlan,
  planCompression,
  planRestore,
} from '../src/main/utils/pricing-file-conversion';

dotenv.config();

const USAGE = 'Usage: compress-pricing-files.ts [--restore] [--dry-run | --apply] [--min-age-minutes N]';

function parseArgs(argv: string[]) {
  const options = { apply: false, dryRun: false, restore: false, minAgeMs: DEFAULT_MIN_AGE_MS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') options.apply = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--restore') options.restore = true;
    else if (arg === '--min-age-minutes') {
      const minutes = Number(argv[++i]);
      if (!Number.isFinite(minutes) || minutes < 0) return null;
      options.minAgeMs = minutes * 60 * 1000;
    } else return null;
  }
  if (options.apply && options.dryRun) return null;
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    process.exit(2);
  }

  if (options.restore) {
    const plan = planRestore();
    if (!options.apply) {
      console.log('Dry run: nothing is changed. Run with --restore --apply to write these files back plain.\n');
      console.log(describeRestorePlan(plan));
      return;
    }
    const outcome = await applyRestore(plan, { log: line => console.log(line) });
    console.log(`\nRestored ${outcome.restored} file${outcome.restored === 1 ? '' : 's'}; removed ${outcome.leftoversRemoved} leftover${outcome.leftoversRemoved === 1 ? '' : 's'}.`);
    if (outcome.failed.length) {
      console.log(`Left as they are (${outcome.failed.length}):`);
      outcome.failed.forEach(entry => console.log(`  - ${entry.file}: ${entry.status}`));
      process.exitCode = 1;
    }
    return;
  }

  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || getMongoDBConnectionURI());
  try {
    const plan = await planCompression();
    if (!options.apply) {
      console.log('Dry run: nothing is changed. Run with --apply to compress the files under "To compress".\n');
      console.log(describeCompressionPlan(plan));
      return;
    }
    const outcome = await applyCompression(plan, { minAgeMs: options.minAgeMs, log: line => console.log(line) });
    console.log(
      `\nCompressed ${outcome.compressed} file${outcome.compressed === 1 ? '' : 's'}: ` +
      `${outcome.plainBytes} -> ${outcome.compressedBytes} bytes; removed ${outcome.leftoversRemoved} leftover${outcome.leftoversRemoved === 1 ? '' : 's'}.`
    );
    if (outcome.skipped.length) {
      console.log(`Skipped (${outcome.skipped.length}), for a later run:`);
      outcome.skipped.forEach(entry => console.log(`  - ${entry.stored}: ${entry.reason}`));
    }
    if (outcome.failed.length) {
      console.log(`Failed (${outcome.failed.length}), left plain:`);
      outcome.failed.forEach(entry => console.log(`  - ${entry.stored}: ${entry.error}`));
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
