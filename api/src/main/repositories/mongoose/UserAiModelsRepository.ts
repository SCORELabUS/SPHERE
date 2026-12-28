import mongoose from 'mongoose';
import RepositoryBase from '../RepositoryBase';
import UserAiModelsMongoose from './models/UserAiModelsMongoose';
import { isReasoning } from '../../services/ai-providers/reasoning';
import type {
  AiProviderStore,
  ProviderFields,
  StoredAssignment,
  StoredKey,
  StoredSettings,
} from '../../services/ai-providers/store';

const objectId = (id: string) => new mongoose.Types.ObjectId(id);
const NOTHING: StoredSettings = { providers: [], assignments: [] };

function toStored(doc: any): StoredSettings {
  return {
    providers: (doc?.providers ?? []).map((item: any) => ({
      id: String(item._id),
      name: item.name,
      type: item.kind ?? 'custom',
      baseUrl: item.baseUrl,
      apiKey: item.apiKey ?? null,
      apiKeyLast4: item.apiKeyLast4 ?? null,
      models: item.models ?? [],
      revision: Number(item.revision) || 1,
      updatedAt: item.updatedAt,
    })),
    assignments: (doc?.assignments ?? []).map((item: any) => ({
      feature: item.feature,
      own: item.own === true,
      providerId: String(item.provider),
      model: item.model,
      reasoning: isReasoning(item.reasoning) ? item.reasoning : 'default',
    })),
  };
}

/** Where the providers of the users and the models of their features are stored. */
class UserAiModelsRepository extends RepositoryBase implements AiProviderStore {
  newId(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  async find(userId: string): Promise<StoredSettings> {
    if (!this.isValidObjectId(userId)) return NOTHING;
    return toStored(await UserAiModelsMongoose.findOne({ _userId: objectId(userId) }).lean());
  }

  async addProvider(
    userId: string,
    provider: ProviderFields & { id: string; apiKey: StoredKey },
    max: number
  ): Promise<StoredSettings | null> {
    const owner = { _userId: objectId(userId) };
    await UserAiModelsMongoose.updateOne(owner, { $setOnInsert: { providers: [], assignments: [] } }, { upsert: true });
    const doc = await UserAiModelsMongoose.findOneAndUpdate(
      { ...owner, [`providers.${max - 1}`]: { $exists: false } },
      {
        $push: {
          providers: {
            _id: objectId(provider.id),
            name: provider.name,
            kind: provider.type,
            baseUrl: provider.baseUrl,
            apiKey: provider.apiKey?.sealed ?? null,
            apiKeyLast4: provider.apiKey?.last4 ?? null,
          },
        },
      },
      { new: true, lean: true }
    );
    return doc ? toStored(doc) : null;
  }

  async updateProvider(
    userId: string,
    providerId: string,
    revision: number,
    changes: ProviderFields & { models: string[]; apiKey?: StoredKey; newRevision: boolean }
  ): Promise<StoredSettings | null> {
    const set: Record<string, unknown> = {
      'providers.$.name': changes.name,
      'providers.$.kind': changes.type,
      'providers.$.baseUrl': changes.baseUrl,
      'providers.$.models': changes.models,
      'providers.$.updatedAt': new Date(),
    };
    if (changes.apiKey !== undefined) {
      set['providers.$.apiKey'] = changes.apiKey?.sealed ?? null;
      set['providers.$.apiKeyLast4'] = changes.apiKey?.last4 ?? null;
    }
    const doc = await UserAiModelsMongoose.findOneAndUpdate(
      { _userId: objectId(userId), providers: { $elemMatch: { _id: objectId(providerId), revision } } },
      { $set: set, ...(changes.newRevision ? { $inc: { 'providers.$.revision': 1 } } : {}) },
      { new: true, lean: true }
    );
    return doc ? toStored(doc) : null;
  }

  async removeProvider(userId: string, providerId: string): Promise<boolean> {
    if (!this.isValidObjectId(providerId)) return false;
    const id = objectId(providerId);
    const result = await UserAiModelsMongoose.updateOne(
      { _userId: objectId(userId), 'providers._id': id },
      { $pull: { providers: { _id: id }, assignments: { provider: id } } }
    );
    return result.modifiedCount > 0;
  }

  async assign(userId: string, assignment: Omit<StoredAssignment, 'own'>, maxModels: number): Promise<StoredSettings | null> {
    const { feature, providerId, model, reasoning } = assignment;
    if (!this.isValidObjectId(providerId)) return null;
    const provider = objectId(providerId);
    // Texts of the user go as literals, so one that starts with $ is not read as a field.
    const text = (value: string) => ({ $literal: value });
    const latestFirst = {
      $slice: [
        { $concatArrays: [[text(model)], { $filter: { input: { $ifNull: ['$$this.models', []] }, as: 'one', cond: { $ne: ['$$one', text(model)] } } }] },
        maxModels,
      ],
    };
    const doc = await UserAiModelsMongoose.findOneAndUpdate(
      { _userId: objectId(userId), 'providers._id': provider },
      [
        {
          $set: {
            assignments: {
              $concatArrays: [
                { $filter: { input: { $ifNull: ['$assignments', []] }, cond: { $ne: ['$$this.feature', text(feature)] } } },
                [{ feature: text(feature), own: true, provider, model: text(model), reasoning: text(reasoning) }],
              ],
            },
            providers: {
              $map: {
                input: '$providers',
                in: { $cond: [{ $eq: ['$$this._id', provider] }, { $mergeObjects: ['$$this', { models: latestFirst }] }, '$$this'] },
              },
            },
          },
        },
      ],
      { new: true, lean: true }
    );
    return doc ? toStored(doc) : null;
  }

  async release(userId: string, feature: string): Promise<StoredSettings> {
    await UserAiModelsMongoose.updateOne(
      { _userId: objectId(userId), 'assignments.feature': feature },
      { $set: { 'assignments.$.own': false } }
    );
    return this.find(userId);
  }

  async destroyByUserId(userId: string): Promise<void> {
    if (!this.isValidObjectId(userId)) return;
    await UserAiModelsMongoose.deleteMany({ _userId: objectId(userId) });
  }
}

export default UserAiModelsRepository;
