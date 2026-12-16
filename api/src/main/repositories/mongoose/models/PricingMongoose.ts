import mongoose, { Schema } from 'mongoose';
import PricingIdentity from './PricingIdentityMongoose';
import PricingAnonymousLink from './PricingAnonymousLinkMongoose';
import MarkdownDocument from './MarkdownDocumentMongoose';
import PricingFavorite from './PricingFavoriteMongoose';
import { generateSlug } from '../../../utils/slug-manager';

const pricingSchema = new Schema(
  {
    pricingId: { type: Schema.Types.ObjectId, ref: 'PricingIdentity', immutable: true },
    name: { type: String, required: true },
    slug: { type: String, required: false },
    _collectionId: { type: String, ref: 'PricingCollection', required: false },
    _organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    version: { type: String, required: true },
    createdAt: { type: Date, required: true },
    // When the version was added to SPHERE, set by the server on insert
    // (`PricingRepository.create`) and never changed. `createdAt` comes from the
    // YAML and can tie (same day, or same second); this breaks the tie.
    addedAt: { type: Date, required: false, immutable: true },
    url: { type: String, required: false },
    currency: { type: String, required: true },
    yaml: { type: String, required: true },
    private: { type: Boolean, required: true, default: false },
    // Whether the pricing is left out of listings for whoever may not read its
    // private versions (search, its organization and its collections). It is
    // the pricing's, not the version's: every version of a pricing carries the
    // same value (`PricingRepository.create` copies it to a new version and
    // `setUnlisted` changes all of them). A missing value means listed. The
    // versions are still read like public ones by anyone with their URL.
    unlisted: { type: Boolean, required: false, default: false },
    // Identifies which pricing this one was forked from, alongside organization/collection/name.
    // Used to match a re-fork of the same origin to the fork already living in the target org,
    // instead of creating a duplicate pricing every time the origin gets a new version.
    forkedFrom: {
      type: {
        pricingId: { type: Schema.Types.ObjectId, ref: 'PricingIdentity', required: true },
        organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
        organizationName: { type: String, required: true },
        organizationDisplayName: { type: String, required: true },
        collectionId: { type: String, ref: 'PricingCollection', required: false },
        collectionName: { type: String, required: false },
        collectionSlug: { type: String, required: false },
        slug: { type: String, required: true },
        name: { type: String, required: true },
        version: { type: String, required: true },
      },
      required: false,
    },
    // The pull request whose merge published this version. Set only by the server
    // when it merges one, and only by number and id: where a fork proposal came
    // from is resolved for each caller, so it never leaks to who cannot read it.
    mergedFrom: {
      type: new Schema(
        {
          number: { type: Number, required: true },
          prId: { type: Schema.Types.ObjectId, ref: 'PricingPullRequest', required: true },
        },
        { _id: false }
      ),
      required: false,
      immutable: true,
    },
    analytics: {
      numberOfFeatures: { type: Number, required: false },
      numberOfInformationFeatures: { type: Number, required: false },
      numberOfIntegrationFeatures: { type: Number, required: false },
      numberOfIntegrationApiFeatures: { type: Number, required: false },
      numberOfIntegrationExtensionFeatures: { type: Number, required: false },
      numberOfIntegrationIdentityProviderFeatures: { type: Number, required: false },
      numberOfIntegrationWebSaaSFeatures: { type: Number, required: false },
      numberOfIntegrationMarketplaceFeatures: { type: Number, required: false },
      numberOfIntegrationExternalDeviceFeatures: { type: Number, required: false },
      numberOfDomainFeatures: { type: Number, required: false },
      numberOfAutomationFeatures: { type: Number, required: false },
      numberOfBotAutomationFeatures: { type: Number, required: false },
      numberOfFilteringAutomationFeatures: { type: Number, required: false },
      numberOfTrackingAutomationFeatures: { type: Number, required: false },
      numberOfTaskAutomationFeatures: { type: Number, required: false },
      numberOfManagementFeatures: { type: Number, required: false },
      numberOfGuaranteeFeatures: { type: Number, required: false },
      numberOfSupportFeatures: { type: Number, required: false },
      numberOfPaymentFeatures: { type: Number, required: false },
      numberOfUsageLimits: { type: Number, required: false },
      numberOfRenewableUsageLimits: { type: Number, required: false },
      numberOfNonRenewableUsageLimits: { type: Number, required: false },
      numberOfResponseDrivenUsageLimits: { type: Number, required: false },
      numberOfTimeDrivenUsageLimits: { type: Number, required: false },
      numberOfPlans: { type: Number, required: false },
      numberOfFreePlans: { type: Number, required: false },
      numberOfPaidPlans: { type: Number, required: false },
      numberOfAddOns: { type: Number, required: false },
      numberOfReplacementAddons: { type: Number, required: false },
      numberOfExtensionAddons: { type: Number, required: false },
      configurationSpaceSize: { type: Number, required: false },
      minSubscriptionPrice: { type: Number, required: false },
      maxSubscriptionPrice: { type: Number, required: false },
    },
  },
  {
    toObject: {
      getters: true,
      virtuals: true,
    },
  }
);

pricingSchema.pre('save', function (next) {
  if (!this.slug && this.name) {
    this.slug = generateSlug(this.name);
  }
  next();
});

pricingSchema.pre('findOneAndUpdate', function (next) {
  const update = this.getUpdate() as any;
  if (update?.name && !update?.slug) {
    update.slug = generateSlug(update.name);
  }
  if (update?.$set?.name && !update?.$set?.slug) {
    update.$set.slug = generateSlug(update.$set.name);
  }
  next();
});

pricingSchema.virtual('collection', {
  ref: 'PricingCollection',
  localField: '_collectionId',
  foreignField: '_id',
  justOne: true,
});

pricingSchema.virtual('organization', {
  ref: 'Organization',
  localField: '_organizationId',
  foreignField: '_id',
  justOne: true,
});

// Adding unique index for [name, _organizationId, version, _collectionId]
pricingSchema.index({ name: 1, _organizationId: 1, version: 1, _collectionId: 1 }, { unique: true });

// Unique slug per organization (includes version and collection to allow multiple versions of the same pricing)
pricingSchema.index({ slug: 1, _organizationId: 1, version: 1, _collectionId: 1 }, { unique: true });

pricingSchema.index({ pricingId: 1, version: 1 }, { unique: true, partialFilterExpression: { pricingId: { $type: 'objectId' } } });

/**
 * Collation of the `yaml` lookups done for every pricing file requested under
 * /static (StaticFilesMiddleware): case-insensitive, so a case-insensitive file
 * system cannot be used to reach a private file under another spelling. The
 * index below uses the same collation so those lookups do not scan the
 * collection.
 */
export const YAML_PATH_COLLATION = { locale: 'en', strength: 2 } as const;

pricingSchema.index({ yaml: 1 }, { name: 'yaml_1_ci', collation: YAML_PATH_COLLATION });

/**
 * Deletes the anonymous links of these pricings whose version is gone (a
 * deleted version, pricing, collection or organization), so a link never
 * outlives what it showed, even if the same pricing and label come back.
 */
async function dropOrphanLinks(ids: any[], connection: any, Model: any) {
  const Link = connection.models.PricingAnonymousLink ||
    connection.model('PricingAnonymousLink', PricingAnonymousLink.schema, 'pricingAnonymousLinks');
  const links: any[] = await Link.find({ pricingId: { $in: ids } }).select('versionId pricingId allVersions').lean();
  if (!links.length) return;
  const alive = new Set((await Model.find({ _id: { $in: links.map(link => link.versionId) } }).select('_id').lean())
    .map((version: any) => String(version._id)));
  const liveFamilies = new Set((await Model.find({ pricingId: { $in: ids } }).select('pricingId').lean()).map((version: any) => String(version.pricingId)));
  const orphans = links.filter(link => link.allVersions ? !liveFamilies.has(String(link.pricingId)) : !alive.has(String(link.versionId))).map(link => link._id);
  if (orphans.length) await Link.deleteMany({ _id: { $in: orphans } });
}

async function refreshIdentities(ids: any[], pricingModel: any, deleted = false) {
  const identityIds = ids.filter(Boolean);
  if (!identityIds.length) return;

  // Hooks can run from ts-migrate's dedicated Connection rather than the
  // application's default mongoose connection. Always resolve both models
  // from the connection that executed the pricing operation; otherwise a
  // migration would query the disconnected global model until buffering
  // times out.
  const connection = pricingModel.db;
  const Model = connection.models.Pricing || connection.model('Pricing', pricingSchema, 'pricings');
  const Identity = connection.models.PricingIdentity ||
    connection.model('PricingIdentity', PricingIdentity.schema, 'pricingIdentities');
  const gone: any[] = [];
  for (const id of identityIds) {
    const current: any = await Model.findOne({ pricingId: id }).lean();
    if (!current) gone.push(id);
    // Every write to a version moves the pricing's revision on, so its ETag changes.
    await Identity.updateOne({ _id: id }, current ? { $set: {
      name: current.name, slug: current.slug, _organizationId: current._organizationId,
      _collectionId: current._collectionId ?? null, deleted: false,
    }, $inc: { revision: 1 } } : { $set: { deleted: true }, $inc: { revision: 1 } });
    // A pricing left without versions takes its pull requests with it, whichever
    // path deleted them (the pricing, its last version, its collection or its
    // organization). A migration's connection may not know the model: then nothing goes.
    if (!current) await connection.models.PricingPullRequest?.deleteMany({ pricingId: id });
  }
  if (deleted) await dropOrphanLinks(identityIds, connection, Model);
  if (deleted && gone.length) await dropDatasheets(gone, connection);
  if (deleted && gone.length) await dropFavorites(gone, connection);
}

/** Deletes the favorites of pricings whose last version is gone: a favorite never outlives its pricing. */
async function dropFavorites(ids: any[], connection: any) {
  const Favorite = connection.models.PricingFavorite ||
    connection.model('PricingFavorite', PricingFavorite.schema, 'pricingFavorites');
  await Favorite.deleteMany({ pricingId: { $in: ids } });
}

/** Deletes the datasheets of pricings whose last version is gone: a datasheet never outlives its pricing. */
async function dropDatasheets(ids: any[], connection: any) {
  const Document = connection.models.MarkdownDocument ||
    connection.model('MarkdownDocument', MarkdownDocument.schema, 'markdownDocuments');
  await Document.deleteMany({ _pricingId: { $in: ids }, purpose: 'pricing-datasheet' });
}
pricingSchema.post('save', async function(doc) { await refreshIdentities([doc.pricingId], doc.constructor); });
for (const operation of ['updateMany', 'deleteMany', 'deleteOne', 'findOneAndDelete'] as const) {
  pricingSchema.pre(operation, async function(this: any) {
    const rows = await this.model.find(this.getFilter()).select('pricingId').lean();
    this.identityIds = rows.map((row: any) => row.pricingId);
  });
  pricingSchema.post(operation, async function(this: any) {
    await refreshIdentities(this.identityIds ?? [], this.model, operation !== 'updateMany');
  });
}

const pricingModel = mongoose.model('Pricing', pricingSchema, 'pricings');

export default pricingModel;
