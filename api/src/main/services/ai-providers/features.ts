/**
 * What runs on a language model and lets each user choose which one. A product declares
 * its features where it creates the service (SPHERE's are in `config/aiProviders.ts`);
 * nothing in this folder knows any of them, so adding one is adding an entry there.
 */
export interface AiFeature {
  /** `<product>/<feature>`, so the features of several products can live side by side. */
  id: string;
  name: string;
  /** What it does with the model, in one line. */
  description: string;
  /** What it asks of a model besides plain answers; trying a model for it checks them. */
  needs: { tools?: boolean; json?: boolean };
  /** The usage limit with the product's own model, as users read it; null when it sets none. */
  limit: string | null;
  /** For a feature that runs in another service, which reaches the model through the gateway. */
  gateway?: {
    /** How long a session lasts: the longest piece of work the feature does with one. */
    sessionMinutes: number;
    /** How long a single call may take; the provider timeout by default. */
    callTimeoutSeconds?: number;
  };
}

const FEATURE_ID = /^[a-z0-9-]{1,40}\/[a-z0-9-]{1,40}$/;

export class AiFeatureRegistry {
  private readonly byId = new Map<string, AiFeature>();

  constructor(features: readonly AiFeature[]) {
    for (const feature of features) {
      if (!FEATURE_ID.test(feature.id)) throw new Error(`"${feature.id}" is not a feature id: use <product>/<feature>.`);
      if (this.byId.has(feature.id)) throw new Error(`The feature "${feature.id}" is declared twice.`);
      this.byId.set(feature.id, feature);
    }
  }

  list(): AiFeature[] {
    return [...this.byId.values()];
  }

  get(id: unknown): AiFeature | null {
    return (typeof id === 'string' && this.byId.get(id)) || null;
  }
}
