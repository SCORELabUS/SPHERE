import mongoose from 'mongoose';
import { up as initializeOAuth } from '../../../migrations/mongo/20261024120000-create-oauth-collections';
import { up as assignPricingIdentities } from '../../../migrations/mongo/2026092005000-pricing-identities';
import { up as initializeServiceTrees } from '../../../migrations/mongo/20261104120000-create-service-trees';
import { up as initializePricingPullRequests } from '../../../migrations/mongo/20261111120000-create-pricing-pull-requests';
import { up as initializeAnonymousLinks } from '../../../migrations/mongo/20261117120000-create-pricing-anonymous-links';
import { up as initializeMarkdownDocuments } from '../../../migrations/mongo/20261130120000-create-markdown-documents';
import { up as initializeArtifacts } from "../../../migrations/mongo/20261215120000-create-artifacts";
import { up as initializePricingFavorites } from '../../../migrations/mongo/20261216120000-create-pricing-favorites';
import { up as initializeUserAiModels } from '../../../migrations/mongo/20261221120000-create-user-ai-models';
import { up as initializeCollectionImports } from '../../../migrations/mongo/20261220120000-create-collection-imports';
import { up as stampPricingAddedAt } from '../../../migrations/mongo/20261106120000-pricing-added-at';
import { up as initializeOrganizationVisibility } from '../../../migrations/mongo/20261120120000-organization-visibility';
import { Seeder } from 'mongo-seeding';
import path from 'path';
import { fileURLToPath } from 'url';
import { getMongoDBConnectionURI } from '../../../config/mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = {
  database: getMongoDBConnectionURI(),
  // The local MongoDB instance is shared with other projects. Seeding is
  // scoped to this connection's DATABASE_NAME and must never drop databases
  // owned by another application (or erase the shared database on startup).
  dropDatabase: false
};

const seeder = new Seeder(config);

const collections = seeder.readCollectionsFromPath(path.resolve(__dirname));

export const seedDatabase = async () => {
  try {
    if (process.env.SEED_RESET_DATABASE === 'true' && mongoose.connection.db) {
      await mongoose.connection.db.dropDatabase();
    }
    await seeder.import(collections);
    // OAuth credentials are never seeded: only create their empty indexed collections.
    await initializeOAuth(mongoose.connection);
    // Service trees (beta) are not seeded either: only their empty indexed collection.
    await initializeServiceTrees(mongoose.connection);
    // Nor pricing pull requests: only their empty indexed collection.
    await initializePricingPullRequests(mongoose.connection);
    // Nor are anonymous links of pricings: only their empty indexed collection.
    await initializeAnonymousLinks(mongoose.connection);
    // Nor are uploaded Markdown files (consumption terms, datasheets): only their empty indexed collection.
    await initializeMarkdownDocuments(mongoose.connection);
    await initializeArtifacts(mongoose.connection);
    // Nor are favorite pricings: only their empty indexed collection.
    await initializePricingFavorites(mongoose.connection);
    // Nor are the AI models users bring: only their empty indexed collection.
    await initializeUserAiModels(mongoose.connection);
    // Nor are collection uploads: only their empty indexed collection.
    await initializeCollectionImports(mongoose.connection);
    await assignPricingIdentities(mongoose.connection);
    await stampPricingAddedAt(mongoose.connection);
    await initializeOrganizationVisibility(mongoose.connection);
    console.log('==== Mongo seeding successfull ====');
  } catch (err) {
    console.error(`Seeding error: ${err}`);
  }
};
