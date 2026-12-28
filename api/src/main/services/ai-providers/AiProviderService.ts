import type { AiFeature, AiFeatureRegistry } from './features';
import {
  AiModelError,
  failureMessage,
  hostOf,
  listProviderModels,
  newLearnedLimits,
  providerChat,
  type LearnedLimits,
  type ProviderConnection,
  type ProviderEndpoint,
  type ProviderFailure,
  type ProviderModel,
} from './openai-compatible';
import { isReasoning, reasoningLevelsOf, type Reasoning, type ReasoningLevel } from './reasoning';
import { EndpointError, assertSafeBaseUrl, baseUrlText, endpointMessage } from './safe-endpoint';
import { openSecret, sealSecret, secretBoxAvailable } from './secret-box';
import type { SessionTokens } from './session-token';
import type { AiProviderStore, StoredAssignment, StoredKey, StoredProvider, StoredSettings } from './store';
import { tryModel, type ModelTrial } from './try-model';

/**
 * The language models users bring: the providers they connect, each with its key, and which
 * of their models each feature uses, the product's own being the default. A model that fails
 * is never replaced by another: the user is told and chooses.
 *
 * A feature that runs here asks for its model (`modelFor`). One that runs in another service
 * goes through the gateway: the browser gets a session token for that feature and hands it
 * over, and the service uses it as the API key of the gateway, which sends the completion to
 * the user's provider. The key never leaves the server: neither the browser nor the other
 * services see it.
 *
 * Which features there are, where things are stored, who may use this and the secret that
 * signs the tokens are given from outside. Nothing here knows the product.
 */

export class AiProviderRequestError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export interface AiProviderServiceOptions {
  store: AiProviderStore;
  features: AiFeatureRegistry;
  sessions: SessionTokens;
  /** Whether this user may use models of their own; asked on every call to the gateway. */
  allows: (userId: string) => Promise<boolean>;
}

export interface ProviderView {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  apiKey: { last4: string | null; readable: boolean } | null;
  /** The models of it picked so far, the latest first. */
  models: string[];
  /** The reasoning levels it documents; each model takes some of them. */
  reasoning: readonly ReasoningLevel[];
  updatedAt: Date;
}

export interface AssignmentView {
  /** False while the feature uses the product's model; the rest is then what to go back to. */
  own: boolean;
  providerId: string;
  model: string;
  reasoning: Reasoning;
}

export interface FeatureView {
  id: string;
  name: string;
  description: string;
  needs: Array<'tools' | 'json'>;
  /** The usage limit with the product's own model; null when it sets none. */
  limit: string | null;
  /** Null until the user picks a model for it. */
  assignment: AssignmentView | null;
}

export interface AiSettingsView {
  /** False when the server cannot store keys (LLM_PROVIDER_ENCRYPTION_KEY unset). */
  available: boolean;
  providers: ProviderView[];
  features: FeatureView[];
  maxProviders: number;
}

export interface ProviderInput {
  name?: unknown;
  type?: unknown;
  baseUrl?: unknown;
  /** On an edit, undefined keeps the stored key; null (or '') is no key. */
  apiKey?: unknown;
  /** The models to keep at hand; the ones in use always stay. */
  models?: unknown;
}

export interface AssignmentInput {
  feature?: unknown;
  /** Null for the product's own model. */
  providerId?: unknown;
  /** Undefined keeps the one the feature had of the same provider. */
  model?: unknown;
  /** Undefined keeps the feature's. */
  reasoning?: unknown;
}

type CheckFailure = { ok: false; reason: ProviderFailure | EndpointError['problem'] | 'no_model_list'; message: string };
export type ConnectionCheck = { ok: true; latencyMs: number; models: ProviderModel[] } | CheckFailure;

/** The model a feature uses, ready to be called. */
export interface FeatureModel {
  endpoint: ProviderEndpoint;
  /** How to name it to the user. */
  name: string;
  /** What its provider turned out not to take; shared by every call to it. */
  learned: LearnedLimits;
}

export const MAX_PROVIDERS = 20;
export const MAX_PICKED_MODELS = 12;
const MAX_NAME_LENGTH = 60;
const MAX_MODEL_LENGTH = 200;
const MAX_API_KEY_LENGTH = 4096;
const MAX_MESSAGES = 200;
const MAX_REMEMBERED_MODELS = 1000;

const NO_MODEL_LIST =
  'It answered, but not with a list of models. Check the base URL; if it is right, type the model in each feature and test it there.';

// A sealed key only opens for the user and provider it was given for.
const keyContext = (userId: string, providerId: string) => `ai-provider:${userId}:${providerId}`;

const hasControlCharacters = (text: string) => [...text].some(char => char < ' ' || char === '\u007f');

const failed = (reason: ProviderFailure | 'no_model_list'): CheckFailure => ({
  ok: false,
  reason,
  message: reason === 'no_model_list' ? NO_MODEL_LIST : failureMessage(reason),
});

const providerNotFound = () => new AiProviderRequestError(404, 'PROVIDER_NOT_FOUND', 'You have no such provider.');

/** How a model of a user is named to them. */
export const modelName = (providerName: string, model: string) => `${providerName} · ${model}`;

/**
 * An error as OpenAI's API words it, so any SDK reads it. Failures of the user's provider
 * answer 424, which SDKs do not retry.
 */
function gatewayError(status: number, code: string, message: string, retryInSeconds?: number | null): GatewayAnswer {
  return {
    status,
    payload: { error: { message, type: 'sphere_provider_error', code } },
    ...(retryInSeconds ? { retryInSeconds } : {}),
  };
}

export interface GatewayAnswer {
  status: number;
  payload: any;
  /** The wait the provider asked for, for a caller that can afford it. */
  retryInSeconds?: number;
}

class AiProviderService {
  private readonly store: AiProviderStore;
  private readonly features: AiFeatureRegistry;
  private readonly sessions: SessionTokens;
  private readonly allows: (userId: string) => Promise<boolean>;
  // What each model's provider refused, so later calls skip it.
  private readonly learned = new Map<string, LearnedLimits>();

  constructor({ store, features, sessions, allows }: AiProviderServiceOptions) {
    this.store = store;
    this.features = features;
    this.sessions = sessions;
    this.allows = allows;
  }

  // --- Settings -----------------------------------------------------------------

  async settings(userId: string): Promise<AiSettingsView> {
    return this.view(userId, await this.store.find(userId));
  }

  async addProvider(userId: string, input: ProviderInput): Promise<AiSettingsView & { providerId: string }> {
    this.requireStorage();
    const type = this.checkType(input.type);
    const apiKey = this.checkApiKey(input.apiKey) ?? null;
    const baseUrl = await this.checkBaseUrl(input.baseUrl);
    const name = this.checkName(input.name, hostOf(baseUrl));
    const id = this.store.newId();
    const saved = await this.store.addProvider(userId, { id, name, type, baseUrl, apiKey: this.seal(apiKey, userId, id) }, MAX_PROVIDERS);
    if (!saved) {
      throw new AiProviderRequestError(409, 'TOO_MANY_PROVIDERS', `You can save at most ${MAX_PROVIDERS} providers. Remove one first.`);
    }
    return { ...this.view(userId, saved), providerId: id };
  }

  async updateProvider(userId: string, providerId: string, input: ProviderInput): Promise<AiSettingsView> {
    this.requireStorage();
    const { providers, assignments } = await this.store.find(userId);
    const stored = this.requireProvider(providers, providerId);
    const type = input.type === undefined ? stored.type : this.checkType(input.type);
    const apiKey = this.checkApiKey(input.apiKey);
    const baseUrl = input.baseUrl === undefined ? stored.baseUrl : await this.checkBaseUrl(input.baseUrl);
    const name = input.name === undefined ? stored.name : this.checkName(input.name, hostOf(baseUrl));
    if (apiKey === undefined && stored.apiKey) this.requireSameAddress(stored, baseUrl);

    const inUse = assignments.filter(item => item.own && item.providerId === stored.id).map(item => item.model);
    const models = input.models === undefined ? stored.models : [...new Set([...this.checkModels(input.models), ...inUse])];
    const saved = await this.store.updateProvider(userId, stored.id, stored.revision, {
      name,
      type,
      baseUrl,
      models,
      // A new name or list of models leaves the sessions under way alone.
      newRevision: apiKey !== undefined || baseUrl !== stored.baseUrl,
      ...(apiKey === undefined ? {} : { apiKey: this.seal(apiKey, userId, stored.id) }),
    });
    if (!saved) {
      throw new AiProviderRequestError(409, 'PROVIDER_CHANGED', 'This provider changed meanwhile. Reload the page and try again.');
    }
    return this.view(userId, saved);
  }

  /** Removes a provider; the features that used it go back to the product's model. */
  async removeProvider(userId: string, providerId: string): Promise<AiSettingsView> {
    if (!(await this.store.removeProvider(userId, providerId))) throw providerNotFound();
    return this.settings(userId);
  }

  /** Tries a connection, saved or not (`providerId` lends its key): the models it offers. */
  async checkConnection(userId: string, input: ProviderInput & { providerId?: unknown }): Promise<ConnectionCheck> {
    const typedKey = this.checkApiKey(input.apiKey);
    const stored = input.providerId === undefined || input.providerId === null
      ? null
      : this.requireProvider((await this.store.find(userId)).providers, input.providerId);
    let baseUrl: string;
    try {
      baseUrl = baseUrlText(await assertSafeBaseUrl(input.baseUrl ?? stored?.baseUrl));
    } catch (err) {
      if (err instanceof EndpointError) return { ok: false, reason: err.problem, message: endpointMessage(err.problem) };
      throw err;
    }
    let apiKey = typedKey ?? null;
    if (typedKey === undefined && stored?.apiKey) {
      this.requireSameAddress(stored, baseUrl);
      apiKey = openSecret(stored.apiKey, keyContext(userId, stored.id));
      if (apiKey === null) return failed('key_unreadable');
    }
    const started = Date.now();
    const listed = await listProviderModels({ baseUrl, apiKey });
    return listed.ok ? { ok: true, latencyMs: Date.now() - started, models: listed.models } : failed(listed.reason);
  }

  /** Gives a feature one of the user's models, or the product's own with a null provider. */
  async assign(userId: string, input: AssignmentInput): Promise<AiSettingsView> {
    const feature = this.requireFeature(input.feature);
    if (input.providerId === null) return this.view(userId, await this.store.release(userId, feature.id));
    const { providerId, model, reasoning } = await this.checkAssignment(userId, feature, input);
    const saved = await this.store.assign(userId, { feature: feature.id, providerId, model, reasoning }, MAX_PICKED_MODELS);
    if (!saved) throw providerNotFound();
    return this.view(userId, saved);
  }

  /** Tries a model for a feature before it is used: that it answers and does what the feature needs. */
  async tryAssignment(userId: string, input: AssignmentInput): Promise<ModelTrial | CheckFailure> {
    const feature = this.requireFeature(input.feature);
    const { provider, model, reasoning } = await this.checkAssignment(userId, feature, input);
    let connection: ProviderConnection;
    try {
      connection = this.connectionOf(userId, provider, model);
    } catch (err) {
      if (err instanceof AiModelError) return failed(err.reason);
      throw err;
    }
    const trial = await tryModel({ ...connection, model, reasoning }, feature.needs);
    return trial.ok ? trial : failed(trial.reason);
  }

  // --- Using the models -----------------------------------------------------------

  /**
   * The user's model for a feature, or null when it uses the product's own. Throws an
   * `AiModelError` when its key can no longer be read: nothing takes its place.
   */
  async modelFor(userId: string, featureId: string): Promise<FeatureModel | null> {
    const chosen = this.chosenFor(await this.store.find(userId), featureId);
    if (!chosen) return null;
    const { provider, assignment } = chosen;
    return this.featureModel(userId, provider, assignment);
  }

  /** Session tokens for features that run in other services; null for one that uses the product's model. */
  async openSessions(userId: string, featureIds: unknown): Promise<Record<string, { token: string; expiresAt: Date } | null>> {
    if (!Array.isArray(featureIds) || featureIds.length === 0 || featureIds.length > this.features.list().length) {
      throw new AiProviderRequestError(400, 'INVALID_FEATURES', '`features` must list the features to open a session for.');
    }
    const settings = await this.store.find(userId);
    return Object.fromEntries(
      featureIds.map(id => {
        const feature = this.requireFeature(id);
        if (!feature.gateway) throw new AiProviderRequestError(400, 'NO_GATEWAY', `${feature.name} does not use the gateway.`);
        const chosen = this.chosenFor(settings, feature.id);
        if (!chosen) return [feature.id, null];
        const { provider, assignment } = chosen;
        const claims = { userId, feature: feature.id, providerId: provider.id, revision: provider.revision, model: assignment.model, reasoning: assignment.reasoning };
        return [feature.id, this.sessions.issue(claims, feature.gateway.sessionMinutes * 60)];
      })
    );
  }

  /**
   * Whether a token still opens a feature's gateway, for a service that wants to know before
   * it starts, and a scope to cache what it makes under: the same for every session of the
   * user with that model.
   */
  async describeSession(token: unknown, featureId: string): Promise<GatewayAnswer> {
    const session = await this.sessionOf(token, featureId);
    if ('status' in session) return session;
    return {
      status: 200,
      payload: { feature: featureId, scope: this.sessions.scopeOf(session.claims), expiresAt: session.claims.expiresAt.toISOString() },
    };
  }

  /**
   * The gateway: a chat completion with the model the token names. Answers the provider's
   * completion, or an error in OpenAI's shape with one of our own messages.
   */
  async complete(token: unknown, featureId: string, body: any): Promise<GatewayAnswer> {
    const session = await this.sessionOf(token, featureId);
    if ('status' in session) return session;
    const { claims, provider } = session;

    if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) {
      return gatewayError(400, 'invalid_request', `The request needs between 1 and ${MAX_MESSAGES} messages.`);
    }
    if (body.stream === true) return gatewayError(400, 'invalid_request', 'Streaming is not supported.');

    let model: FeatureModel;
    try {
      model = this.featureModel(claims.userId, provider, claims);
    } catch (err) {
      if (err instanceof AiModelError) return gatewayError(424, `provider_${err.reason}`, err.message);
      throw err;
    }
    const seconds = this.features.get(featureId)?.gateway?.callTimeoutSeconds;
    const result = await providerChat(model.endpoint, body, { learned: model.learned, ...(seconds ? { timeoutMs: seconds * 1000 } : {}) });
    if (result.ok) return { status: 200, payload: result.payload };
    return gatewayError(424, `provider_${result.reason}`, failureMessage(result.reason, model.name), result.retryInSeconds);
  }

  // --- Inside -------------------------------------------------------------------

  /**
   * What a token opens. It keeps the model it was issued with even if the feature uses
   * another by now, so work under way ends as it began.
   */
  private async sessionOf(token: unknown, featureId: string) {
    const expired = gatewayError(401, 'invalid_token', 'Your session with your AI model expired. Send the message again.');
    const claims = this.sessions.verify(token);
    if (!claims || claims.feature !== featureId || !this.features.get(featureId)?.gateway) return expired;
    const provider = (await this.store.find(claims.userId)).providers.find(item => item.id === claims.providerId);
    if (!provider || provider.revision !== claims.revision || !(await this.allows(claims.userId))) return expired;
    return { claims, provider };
  }

  private chosenFor({ providers, assignments }: StoredSettings, featureId: string) {
    const assignment = assignments.find(item => item.feature === featureId && item.own);
    const provider = assignment && providers.find(item => item.id === assignment.providerId);
    return assignment && provider ? { assignment, provider } : null;
  }

  private connectionOf(userId: string, provider: StoredProvider, model: string): ProviderConnection {
    const apiKey = provider.apiKey ? openSecret(provider.apiKey, keyContext(userId, provider.id)) : null;
    if (provider.apiKey && apiKey === null) throw new AiModelError('key_unreadable', modelName(provider.name, model));
    return { baseUrl: provider.baseUrl, apiKey };
  }

  private featureModel(userId: string, provider: StoredProvider, { model, reasoning }: Pick<StoredAssignment, 'model' | 'reasoning'>): FeatureModel {
    return {
      endpoint: { ...this.connectionOf(userId, provider, model), model, reasoning },
      name: modelName(provider.name, model),
      learned: this.learnedFor([userId, provider.id, provider.revision, model, reasoning].join(':')),
    };
  }

  private learnedFor(key: string): LearnedLimits {
    let learned = this.learned.get(key);
    if (!learned) {
      if (this.learned.size >= MAX_REMEMBERED_MODELS) this.learned.clear();
      learned = newLearnedLimits();
      this.learned.set(key, learned);
    }
    return learned;
  }

  private view(userId: string, { providers, assignments }: StoredSettings): AiSettingsView {
    return {
      available: secretBoxAvailable(),
      providers: providers.map(provider => ({
        id: provider.id,
        name: provider.name,
        type: provider.type,
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey
          ? { last4: provider.apiKeyLast4 || null, readable: openSecret(provider.apiKey, keyContext(userId, provider.id)) !== null }
          : null,
        models: provider.models,
        reasoning: reasoningLevelsOf(hostOf(provider.baseUrl)),
        updatedAt: provider.updatedAt,
      })),
      features: this.features.list().map(feature => {
        const stored = assignments.find(item => item.feature === feature.id);
        return {
          id: feature.id,
          name: feature.name,
          description: feature.description,
          needs: (['tools', 'json'] as const).filter(need => feature.needs[need]),
          limit: feature.limit,
          assignment: stored
            ? { own: stored.own, providerId: stored.providerId, model: stored.model, reasoning: stored.reasoning }
            : null,
        };
      }),
      maxProviders: MAX_PROVIDERS,
    };
  }

  /** The model an assignment asks for, with what it leaves out taken from what the feature had. */
  private async checkAssignment(userId: string, feature: AiFeature, input: AssignmentInput) {
    const { providers, assignments } = await this.store.find(userId);
    const provider = this.requireProvider(providers, input.providerId);
    const before = assignments.find(item => item.feature === feature.id);
    const model = input.model === undefined && before?.providerId === provider.id ? before.model : this.checkModel(input.model);

    const levels: readonly string[] = ['default', ...reasoningLevelsOf(hostOf(provider.baseUrl))];
    if (input.reasoning !== undefined && (!isReasoning(input.reasoning) || !levels.includes(input.reasoning))) {
      throw new AiProviderRequestError(400, 'INVALID_REASONING', `The reasoning for ${provider.name} is one of: ${levels.join(', ')}.`);
    }
    // One kept from another provider may not exist in this one.
    const kept = before && levels.includes(before.reasoning) ? before.reasoning : 'default';
    return { provider, providerId: provider.id, model, reasoning: (input.reasoning as Reasoning | undefined) ?? kept };
  }

  /**
   * A stored key only ever goes to the address it was given for: another one takes the
   * key again (or no key), so a hijacked session cannot send it elsewhere.
   */
  private requireSameAddress(stored: StoredProvider, baseUrl: string) {
    if (new URL(stored.baseUrl).origin === new URL(baseUrl).origin) return;
    throw new AiProviderRequestError(400, 'API_KEY_REQUIRED', 'Enter the API key for the new address, or choose no key if it needs none.');
  }

  private requireFeature(id: unknown): AiFeature {
    const feature = this.features.get(id);
    if (!feature) throw new AiProviderRequestError(400, 'UNKNOWN_FEATURE', 'There is no such feature.');
    return feature;
  }

  private requireProvider(providers: StoredProvider[], id: unknown): StoredProvider {
    const provider = providers.find(item => item.id === id);
    if (!provider) throw providerNotFound();
    return provider;
  }

  private requireStorage() {
    if (!secretBoxAvailable()) throw new AiProviderRequestError(503, 'UNAVAILABLE', 'This server cannot store AI providers.');
  }

  private seal(apiKey: string | null, userId: string, providerId: string): StoredKey {
    if (apiKey === null) return null;
    // The end of a short key would give most of it away.
    return { sealed: sealSecret(apiKey, keyContext(userId, providerId)), last4: apiKey.length >= 12 ? apiKey.slice(-4) : '' };
  }

  private async checkBaseUrl(raw: unknown): Promise<string> {
    try {
      return baseUrlText(await assertSafeBaseUrl(raw));
    } catch (err) {
      if (err instanceof EndpointError) throw new AiProviderRequestError(400, err.problem.toUpperCase(), err.message);
      throw err;
    }
  }

  private checkModel(raw: unknown): string {
    const model = typeof raw === 'string' ? raw.trim() : '';
    if (!model || model.length > MAX_MODEL_LENGTH || hasControlCharacters(model)) {
      throw new AiProviderRequestError(400, 'INVALID_MODEL', `Enter the model (at most ${MAX_MODEL_LENGTH} characters).`);
    }
    return model;
  }

  private checkModels(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length > MAX_PICKED_MODELS) {
      throw new AiProviderRequestError(400, 'INVALID_MODELS', `\`models\` is a list of at most ${MAX_PICKED_MODELS} models.`);
    }
    return raw.map(model => this.checkModel(model));
  }

  /** The name the user knows it by; its host when they give none. */
  private checkName(raw: unknown, fallback: string): string {
    if (raw === undefined || raw === null || raw === '') return fallback.slice(0, MAX_NAME_LENGTH);
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > MAX_NAME_LENGTH || hasControlCharacters(name)) {
      throw new AiProviderRequestError(400, 'INVALID_NAME', `The name takes at most ${MAX_NAME_LENGTH} characters.`);
    }
    return name;
  }

  private checkType(raw: unknown): string {
    if (raw === undefined || raw === null) return 'custom';
    if (typeof raw !== 'string' || !/^[a-z0-9-]{1,40}$/.test(raw)) {
      throw new AiProviderRequestError(400, 'INVALID_TYPE', 'The type is a short lowercase identifier, such as openai or custom.');
    }
    return raw;
  }

  /** Undefined when none was given, null for no key. */
  private checkApiKey(raw: unknown): string | null | undefined {
    if (raw === undefined) return undefined;
    if (raw === null || raw === '') return null;
    if (typeof raw !== 'string' || raw.length > MAX_API_KEY_LENGTH || /\s/.test(raw) || hasControlCharacters(raw)) {
      throw new AiProviderRequestError(400, 'INVALID_API_KEY', 'The API key is not valid: paste it without spaces.');
    }
    return raw;
  }
}

export default AiProviderService;
