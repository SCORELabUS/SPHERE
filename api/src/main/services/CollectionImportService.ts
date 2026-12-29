import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import container from '../config/container';
import { importTerms } from './artifacts/collections';
import { hasBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';
import CollectionImportRepository, { StoredCollectionImport } from '../repositories/mongoose/CollectionImportRepository';
import PricingCollectionRepository from '../repositories/mongoose/PricingCollectionRepository';
import PricingRepository from '../repositories/mongoose/PricingRepository';
import UserRepository from '../repositories/mongoose/UserRepository';
import { generateSlug } from '../repositories/mongoose/models/PricingCollectionMongoose';
import { PermissionEngine } from '../policies/PermissionEngine';
import { scopeOrganizationIds } from '../policies/organizationVisibility';
import { RetrievedCollection } from '../types/database/PricingCollection';
import {
  CollectionImportError,
  CollectionImportFile,
  CollectionImportView,
  collectionImportSettings,
} from '../types/models/CollectionImport';
import { LeanUser } from '../types/models/User';
import { finalizePricingFile, resolvePricingFile } from '../utils/pricing-files';
import { decompressZip } from '../utils/zip-manager';
import { PricingAnalysisPool } from '../workers/PricingAnalysisPool';
import type PermissionService from './PermissionService';
import type PricingCollectionService from './PricingCollectionService';
import type NotificationService from './NotificationService';

/** Error messages are stored and shown in full up to this length. */
const MAX_ERROR_LENGTH = 1000;
/** Files between two checks that the uploader may still edit the collection. */
const PERMISSION_CHECK_EVERY = 20;

const errorText = (error: unknown) => {
  const message = (error instanceof Error ? error.message : String(error)).trim();
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH - 1)}…` : message;
};

/** `<folder>/<file>` inside the ZIP, also where paths use backslashes (Windows). */
const zipEntryName = (file: string) => file.split(/[\\/]/).slice(-2).join('/');

/** The name a pricing of a ZIP gets: the first word of its SaaS name, capitalised, as before. */
const pricingNameOf = (saasName: string) => {
  const word = String(saasName ?? '').split(' ')[0];
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
};

interface FileOutcome {
  status: 'done' | 'failed';
  error?: string;
}

/**
 * Collections uploaded as a ZIP. The request does what is quick (permission,
 * limits, extracting the ZIP, creating the collection) and the pricings are
 * read, analysed and added afterwards, one file after another, in a thread of
 * `PricingAnalysisPool`: MiniZinc and pricing4ts never hold the request nor
 * the event loop. Each file keeps its status in `collectionImports`, so an
 * import interrupted by a restart goes on where it stopped (`recover`).
 *
 * The queue lives in this process, like the revision queue of
 * `utils/pricing-revision-lock.ts`: running several API processes would need
 * claims that expire, not only `requeueInterrupted` at startup.
 */
class CollectionImportService {
  private readonly importRepository: CollectionImportRepository;
  private readonly pricingCollectionRepository: PricingCollectionRepository;
  private readonly pricingRepository: PricingRepository;
  private readonly userRepository: UserRepository;
  private readonly permissionEngine = new PermissionEngine();
  private pool: PricingAnalysisPool | null = null;
  private readonly loops = new Set<Promise<void>>();
  private wanted = false;
  private paused = false;
  private readonly waiters = new Map<string, Array<(view: CollectionImportView) => void>>();
  private readonly retries = new Set<NodeJS.Timeout>();

  constructor() {
    this.importRepository = container.resolve('collectionImportRepository');
    this.pricingCollectionRepository = container.resolve('pricingCollectionRepository');
    this.pricingRepository = container.resolve('pricingRepository');
    this.userRepository = container.resolve('userRepository');
  }

  private get permissionService(): PermissionService {
    return container.resolve('permissionService');
  }

  private get pricingCollectionService(): PricingCollectionService {
    return container.resolve('pricingCollectionService');
  }

  private get notificationService(): NotificationService {
    return container.resolve('notificationService');
  }

  // ---------------------------------------------------------------- request

  /**
   * Checks the upload, extracts the ZIP and creates the collection, then queues
   * its pricings. Answers at once: the import goes on in the background.
   */
  async start(
    file: { path?: string } | undefined,
    body: Record<string, unknown>,
    organizationId: string,
    reqUser: LeanUser
  ): Promise<{ job: CollectionImportView; collection: RetrievedCollection }> {
    try {
      return await this.prepare(file, body, organizationId, reqUser);
    } finally {
      if (file?.path) {
        await fs.promises.rm(file.path, { force: true }).catch(error => {
          console.error('Error removing an uploaded collection ZIP:', error);
        });
      }
    }
  }

  private async prepare(
    file: { path?: string } | undefined,
    body: Record<string, unknown>,
    organizationId: string,
    reqUser: LeanUser
  ): Promise<{ job: CollectionImportView; collection: RetrievedCollection }> {
    await this.assertMayCreate(organizationId, reqUser);
    const settings = collectionImportSettings();
    if (!file?.path) throw new Error('INVALID DATA: Attach the collection as a ZIP file in the "zip" field.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || !generateSlug(name)) throw new Error('INVALID DATA: The collection needs a name.');

    const mine = await this.importRepository.countActive(reqUser.id);
    if (mine >= settings.maxActivePerUser) {
      throw new Error(`TOO MANY REQUESTS: You already have ${mine} collection uploads in progress. Wait until one of them finishes.`);
    }
    if ((await this.importRepository.countActive()) >= settings.maxQueued) {
      throw new Error('TOO MANY REQUESTS: SPHERE is processing many collection uploads right now. Try again in a few minutes.');
    }

    const slug = generateSlug(name);
    const conflict = 'CONFLICT: A collection with this name already exists. Please choose another name.';
    if (await this.pricingCollectionRepository.findRefByFolder(organizationId, slug)) throw new Error(conflict);

    let collection: RetrievedCollection | undefined;
    let importPath: string | undefined;
    const importId = new mongoose.Types.ObjectId().toString();
    try {
      // A failed or concurrent upload must never write to a previous import's files.
      const collectionPath = this.pricingCollectionService._getExtractPath(organizationId, slug);
      await fs.promises.mkdir(collectionPath, { recursive: true });
      importPath = await fs.promises.mkdtemp(path.join(collectionPath, 'import-'));
      const documents = new Map<string, string>();
      const extracted = await decompressZip(file.path, importPath, hasBetaFeatures(reqUser) ? documents : undefined, {
        maxFiles: settings.maxFiles,
        maxBytes: settings.maxExtractedBytes,
      });
      const files = extracted.map(absolute => ({ name: zipEntryName(absolute), yaml: this.storedPathOf(absolute) }));

      try {
        collection = await this.pricingCollectionRepository.create({
          name,
          slug,
          description: typeof body.description === 'string' ? body.description : undefined,
          private: String(body.private).toLowerCase() === 'true',
          _organizationId: organizationId,
          importing: { importId, processed: 0, total: files.length },
        });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new Error(conflict);
        throw error;
      }

      const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
      if (orgRole === 'MEMBER') {
        try {
          await this.permissionService.grantEntityPermission(reqUser.id, organizationId, 'collection', slug, {
            GET: true,
            PUT: true,
            DELETE: true,
            CREATE: true,
          });
        } catch {
          // Permission grant failure should not block collection creation
        }
      }

      const otherErrors: CollectionImportError[] = [];
      await importTerms(documents, organizationId, collection.id, reqUser, otherErrors);

      const stored = await this.importRepository.create({
        id: importId,
        userId: reqUser.id,
        organizationId,
        collectionId: collection.id,
        collectionName: collection.name,
        collectionSlug: collection.slug,
        files,
        otherErrors: otherErrors.map(item => ({ name: item.name, error: errorText(item.error) })),
      });
      this.kick();
      return { job: this.view(stored, { id: collection.id, name: collection.name, slug: collection.slug }), collection };
    } catch (error) {
      try {
        if (collection) await this.pricingCollectionRepository.destroyWithPricings(collection.id);
        if (importPath) await fs.promises.rm(importPath, { recursive: true, force: true });
      } catch (cleanupError) {
        console.error('Error cleaning up a failed collection import:', cleanupError);
      }
      throw error;
    }
  }

  private async assertMayCreate(organizationId: string, reqUser: LeanUser) {
    const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
    const batchCtx = await this.permissionService.buildBatchContext(
      reqUser.id,
      organizationId,
      orgRole,
      reqUser.role === 'ADMIN'
    );
    const result = this.permissionEngine.evaluate({
      userId: reqUser.id,
      organizationId,
      entityType: 'collection',
      action: 'CREATE',
      userOrgRole: orgRole,
      isGlobalAdmin: reqUser.role === 'ADMIN',
      orgPermissions: batchCtx.orgPermissions.get('collection'),
    });
    if (!result.allowed) throw new Error(`PERMISSION ERROR: ${result.reason}`);
  }

  /** The path pricings store as `yaml` (`static/collections/...`) for an extracted file. */
  private storedPathOf(absolute: string): string {
    const statics = path.resolve(process.env.SERVER_STATICS_FOLDER || 'public/');
    const stored = path.relative(statics, path.resolve(absolute)).split(path.sep).join('/');
    if (resolvePricingFile(stored) !== path.resolve(absolute)) {
      throw new Error('INVALID DATA: Invalid pricing path - it must be inside the collections folder.');
    }
    return stored;
  }

  // ------------------------------------------------------------------ reads

  async list(reqUser: LeanUser, options: { active?: boolean; collectionId?: string } = {}): Promise<CollectionImportView[]> {
    const stored = await this.importRepository.findByUser(reqUser.id, { ...options, limit: 20 });
    const visible = await this.withinCredential(reqUser, stored);
    return Promise.all(visible.map(async item => this.view(item, await this.collectionOf(item))));
  }

  /** One of the caller's own imports; anyone else's answers like a missing one. */
  async show(id: string, reqUser: LeanUser): Promise<CollectionImportView> {
    const stored = await this.importRepository.findById(id);
    if (!stored || stored.userId !== reqUser.id || !(await this.withinCredential(reqUser, [stored])).length) {
      throw new Error('NOT FOUND: Collection upload not found');
    }
    return this.view(stored, await this.collectionOf(stored));
  }

  /** An API key only reads the imports of the organizations it reaches. */
  private async withinCredential(reqUser: LeanUser, items: StoredCollectionImport[]) {
    if (!(reqUser as { apiKey?: unknown }).apiKey || items.length === 0) return items;
    const reachable = new Set(await scopeOrganizationIds(reqUser, [...new Set(items.map(item => item.organizationId))]));
    return items.filter(item => reachable.has(item.organizationId));
  }

  private async collectionOf(item: StoredCollectionImport) {
    const current = await this.importRepository.findCollection(item.collectionId);
    return current ? { id: item.collectionId, name: current.name, slug: current.slug } : null;
  }

  private view(
    stored: StoredCollectionImport,
    collection: { id: string; name: string; slug: string } | null
  ): CollectionImportView {
    const failed = stored.files.filter(file => file.status === 'failed');
    // A stopped upload also lists the files it never reached, so the report names every file left out.
    const notReached = stored.status === 'failed' ? stored.files.filter(file => file.status === 'pending') : [];
    return {
      id: stored.id,
      status: stored.status,
      organizationId: stored.organizationId,
      collection,
      total: stored.files.length,
      processed: stored.processed,
      added: stored.files.filter(file => file.status === 'done').length,
      pricingsWithErrors: [
        ...failed.map(file => ({ name: file.name, error: file.error ?? 'The pricing could not be added.' })),
        ...notReached.map(file => ({ name: file.name, error: 'Not added: the upload stopped before this file.' })),
        ...stored.otherErrors,
      ],
      error: stored.error ?? null,
      createdAt: new Date(stored.createdAt).toISOString(),
      startedAt: stored.startedAt ? new Date(stored.startedAt).toISOString() : null,
      finishedAt: stored.finishedAt ? new Date(stored.finishedAt).toISOString() : null,
    };
  }

  /** Resolves once the import finished (done or failed), for callers that answer at the end. */
  async waitFor(id: string): Promise<CollectionImportView> {
    const finished = new Promise<CollectionImportView>(resolve => {
      const list = this.waiters.get(id) ?? [];
      list.push(resolve);
      this.waiters.set(id, list);
    });
    const stored = await this.importRepository.findById(id);
    if (stored && (stored.status === 'done' || stored.status === 'failed')) this.settle(stored);
    return finished;
  }

  private settle(stored: StoredCollectionImport, collection?: { id: string; name: string; slug: string } | null) {
    const list = this.waiters.get(stored.id);
    if (!list) return;
    this.waiters.delete(stored.id);
    const view = this.view(stored, collection ?? null);
    for (const resolve of list) resolve(view);
  }

  // ------------------------------------------------------------ processing

  /** Imports a stopped API left half done wait their turn again; then the queue starts. */
  async recover(): Promise<void> {
    const requeued = await this.importRepository.requeueInterrupted();
    if (requeued > 0) console.log(`[Collection imports] Resuming ${requeued} interrupted collection upload(s).`);
    this.kick();
  }

  /** Resolves when no import is being processed (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.loops.size > 0) await Promise.allSettled([...this.loops]);
  }

  /** Takes no new import (the one in progress goes on) until `resume`. */
  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.kick();
  }

  async close(): Promise<void> {
    this.pause();
    for (const timer of this.retries) clearTimeout(timer);
    this.retries.clear();
    await this.idle();
    await this.pool?.close();
    this.pool = null;
  }

  private kick() {
    this.wanted = true;
    if (this.paused) return;
    const { concurrency } = collectionImportSettings();
    while (this.loops.size < concurrency) {
      const loop: Promise<void> = this.loop().finally(() => {
        this.loops.delete(loop);
      });
      this.loops.add(loop);
    }
  }

  private async loop(): Promise<void> {
    for (;;) {
      if (this.paused) return;
      this.wanted = false;
      let job: StoredCollectionImport | null;
      try {
        job = await this.importRepository.claimNext();
      } catch (error) {
        console.error('[Collection imports] Could not read the queue:', error);
        return;
      }
      if (!job) {
        // An import queued while this loop was looking: look again.
        if (this.wanted) continue;
        return;
      }
      try {
        await this.process(job);
      } catch (error) {
        // Usually the database connection dropped for a moment: the files
        // already handled are recorded, so it goes on later from where it
        // stopped, and `maxAttempts` fails it if the error keeps coming back.
        console.error(`[Collection imports] Import ${job.id} stopped on an error; it will go on later:`, error);
        this.retryLater(job.id, collectionImportSettings().retryDelayMs);
      }
    }
  }

  /** Puts an import that stopped on an error back in the queue after `delay`. */
  private retryLater(id: string, delay: number) {
    const timer = setTimeout(async () => {
      this.retries.delete(timer);
      try {
        await this.importRepository.requeue(id);
        this.kick();
      } catch (error) {
        console.error(`[Collection imports] Could not queue import ${id} again:`, error);
        this.retryLater(id, Math.min(delay * 2, 60_000));
      }
    }, delay);
    timer.unref();
    this.retries.add(timer);
  }

  private analysisPool(): PricingAnalysisPool {
    if (!this.pool) this.pool = new PricingAnalysisPool(collectionImportSettings().concurrency);
    return this.pool;
  }

  private async process(job: StoredCollectionImport) {
    const settings = collectionImportSettings();
    if (job.attempts > settings.maxAttempts) {
      await this.fail(job, 'The upload was interrupted too many times (restarts or errors). Upload the missing pricings again.');
      return;
    }
    const user = await this.userRepository.findById(job.userId);
    if (!user) {
      await this.fail(job, 'The account that uploaded the collection no longer exists.');
      return;
    }

    let processed = job.processed;
    let sinceCheck = PERMISSION_CHECK_EVERY;
    for (const [index, file] of job.files.entries()) {
      if (file.status !== 'pending') continue;
      const collection = await this.importRepository.findCollection(job.collectionId);
      if (!collection) {
        await this.fail(job, 'The collection was deleted before all its pricings were added.');
        return;
      }
      if (sinceCheck >= PERMISSION_CHECK_EVERY) {
        const put = await this.permissionService.checkCollectionPut(user, job.organizationId, collection.slug);
        if (!put.allowed) {
          await this.fail(job, 'You can no longer edit this collection, so the rest of its pricings were not added.');
          return;
        }
        sinceCheck = 0;
      }
      sinceCheck++;

      const outcome = await this.addFile(job, file);
      if (outcome === 'collection-gone') {
        await this.fail(job, 'The collection was deleted before all its pricings were added.');
        return;
      }
      if (await this.importRepository.markFile(job.id, index, outcome.status, outcome.error)) processed++;
      await this.importRepository.setCollectionProgress(job.collectionId, job.id, processed, job.files.length);
    }
    await this.complete(job, 'done');
  }

  private async addFile(job: StoredCollectionImport, file: CollectionImportFile): Promise<FileOutcome | 'collection-gone'> {
    const absolute = resolvePricingFile(file.yaml);
    if (!absolute) return { status: 'failed', error: 'The file of this pricing could not be found.' };

    // Added before a restart, and not recorded yet: kept as it is.
    if (await this.importRepository.isStoredPricingFile(job.collectionId, file.yaml)) {
      await finalizePricingFile(file.yaml);
      return { status: 'done' };
    }

    let analysis;
    try {
      analysis = await this.analysisPool().analyse(absolute, collectionImportSettings().fileTimeoutMs);
    } catch (error) {
      await this.discardFile(absolute);
      return { status: 'failed', error: errorText(error) };
    }

    const { pricing, analytics } = analysis;
    try {
      await this.pricingRepository.create([
        {
          name: pricingNameOf(pricing.saasName),
          version: pricing.version,
          // The stored collection comes without `_id` (toObject transform).
          _collectionId: job.collectionId,
          _organizationId: job.organizationId,
          currency: pricing.currency,
          createdAt: new Date(pricing.createdAt),
          url: '',
          yaml: file.yaml,
          analytics,
        },
      ]);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        await this.discardFile(absolute);
        return {
          status: 'failed',
          error: `Another pricing of this collection is already called ${pricingNameOf(pricing.saasName)} with version ${pricing.version}.`,
        };
      }
      // Kept for the retry; if the import fails, `fail` discards it.
      throw error;
    }
    // Deleted while this file was being analysed: what was added goes with it.
    if (!(await this.importRepository.findCollection(job.collectionId))) {
      await this.importRepository.dropPricingsOfCollection(job.collectionId);
      return 'collection-gone';
    }
    // Each file is final once stored: compressed from here on.
    await finalizePricingFile(file.yaml);
    return { status: 'done' };
  }

  /** The extracted file of a pricing that was not added: nothing refers to it. */
  private async discardFile(absolute: string) {
    await fs.promises.rm(absolute, { force: true }).catch(() => undefined);
  }

  private async fail(job: StoredCollectionImport, reason: string) {
    // The files it did not reach will never be added: nothing refers to them.
    const current = await this.importRepository.findById(job.id);
    for (const file of current?.files ?? []) {
      if (file.status !== 'pending') continue;
      const absolute = resolvePricingFile(file.yaml);
      if (absolute && !(await this.importRepository.isStoredPricingFile(job.collectionId, file.yaml))) {
        await this.discardFile(absolute);
      }
    }
    await this.complete(job, 'failed', reason);
  }

  private async complete(job: StoredCollectionImport, status: 'done' | 'failed', reason?: string) {
    if (await this.importRepository.findCollection(job.collectionId)) {
      try {
        await this.pricingCollectionService.updateCollectionAnalytics(job.collectionId);
      } catch (error) {
        console.error(`[Collection imports] Could not update the analytics of collection ${job.collectionId}:`, error);
      }
    }
    await this.importRepository.clearCollectionProgress(job.collectionId, job.id);
    await this.importRepository.finish(job.id, status, collectionImportSettings().retentionMs, reason);
    const stored = await this.importRepository.findById(job.id);
    if (!stored) return;
    const collection = await this.collectionOf(stored);
    await this.notify(stored, collection).catch(error =>
      console.error(`[Collection imports] Could not notify the end of import ${job.id}:`, error)
    );
    this.settle(stored, collection);
  }

  private async notify(stored: StoredCollectionImport, collection: { id: string; name: string; slug: string } | null) {
    const view = this.view(stored, collection);
    const name = collection?.name ?? stored.collectionName;
    const added = `${view.added} of ${view.total} ${view.total === 1 ? 'pricing was' : 'pricings were'} added to "${name}".`;
    const failedFiles = view.pricingsWithErrors.length;
    const failedText = failedFiles > 0 ? ` ${failedFiles} ${failedFiles === 1 ? 'file' : 'files'} could not be added.` : '';
    const title = stored.status === 'failed'
      ? 'Collection upload stopped'
      : failedFiles > 0
        ? 'Collection uploaded with errors'
        : 'Collection uploaded';
    const message = stored.status === 'failed' ? `${stored.error ?? ''} ${added}`.trim() : `${added}${failedText}`;
    await this.notificationService.createNotification({
      userId: stored.userId,
      kind: 'CollectionImport',
      title,
      message,
      data: {
        importId: stored.id,
        organizationId: stored.organizationId,
        collectionId: stored.collectionId,
        ...(collection ? { collectionSlug: collection.slug } : {}),
        status: stored.status,
      },
    });
  }
}

export default CollectionImportService;
