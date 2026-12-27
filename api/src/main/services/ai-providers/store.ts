import type { SealedSecret } from './secret-box';
import type { Reasoning } from './reasoning';

/** What is kept of a user's providers and of the model each feature uses. */

/** A connection to an OpenAI-compatible API, saved once however many of its models are used. */
export interface StoredProvider {
  id: string;
  name: string;
  /** The preset it was added with (openai, anthropic, custom...): only for its label. */
  type: string;
  baseUrl: string;
  apiKey: SealedSecret | null;
  apiKeyLast4: string | null;
  /** The models of it the user has picked, the latest first. */
  models: string[];
  /** Moves on when its address or key change, which ends the sessions issued before. */
  revision: number;
  updatedAt: Date;
}

/** The model a feature uses. With `own` false it is the product's, and the rest is what to go back to. */
export interface StoredAssignment {
  feature: string;
  own: boolean;
  providerId: string;
  model: string;
  reasoning: Reasoning;
}

export interface StoredSettings {
  providers: StoredProvider[];
  assignments: StoredAssignment[];
}

/** Undefined keeps the stored key; null is no key. */
export type StoredKey = { sealed: SealedSecret; last4: string } | null;

export interface ProviderFields {
  name: string;
  type: string;
  baseUrl: string;
}

export interface AiProviderStore {
  /** A fresh id for a provider, needed before it is stored: its key is sealed for it. */
  newId(): string;
  find(userId: string): Promise<StoredSettings>;
  /** Null when the user already has `max` providers. */
  addProvider(userId: string, provider: ProviderFields & { id: string; apiKey: StoredKey }, max: number): Promise<StoredSettings | null>;
  /** Changes a provider still at `revision`; null when its address or key changed meanwhile, or it went. */
  updateProvider(
    userId: string,
    providerId: string,
    revision: number,
    changes: ProviderFields & { models: string[]; apiKey?: StoredKey; newRevision: boolean }
  ): Promise<StoredSettings | null>;
  /** Removes a provider and what features had of it; false when there was none. */
  removeProvider(userId: string, providerId: string): Promise<boolean>;
  /** Gives a feature a model of a saved provider, which joins the ones picked of it; null when there is no such provider. */
  assign(userId: string, assignment: Omit<StoredAssignment, 'own'>, maxModels: number): Promise<StoredSettings | null>;
  /** Sends a feature back to the product's model, remembering what it used. */
  release(userId: string, feature: string): Promise<StoredSettings>;
}
