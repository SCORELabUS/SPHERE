export interface BetaFeature {
  /** Part of SPHERE where the feature shows up, e.g. 'ORBIT' or 'Pricing editor'. */
  area: string;
  name: string;
  description: string;
}

/**
 * Features that only users who turned on Settings → Beta features can see.
 *
 * To add one, register it here and wrap its UI in `<BetaGate feature="...">` (or
 * check `useBetaFeature('...')`); guard its API routes with `requireBetaFeatures`.
 * When it graduates, delete its entry: the compiler then points at every gate left.
 *
 * Example:
 *   'orbit-voice-input': {
 *     area: 'ORBIT',
 *     name: 'Voice input',
 *     description: 'Dictate your messages to ORBIT.',
 *   },
 */
export const BETA_FEATURES = {
  'consumption-terms': { area:'Artifacts', name:'Consumption Terms', description:'Publish, follow and review versioned Markdown agreements in organizations, services and collections.' },
  'organization-services': {
    area: 'Organizations',
    name: 'Services',
    description: 'A Services tab with the tree of services an organization offers and the pricings of each one.',
  },
  'pricing-datasheet': {
    area: 'Pricings',
    name: 'Datasheet',
    description:
      'A Datasheet tab on pricings whose YAML says custom.type: api-product, with a Markdown document about the API, such as its capacity curves.',
  },
  'orbit-editor': {
    area: 'Pricing editor',
    name: 'ORBIT in the editor',
    description:
      'Ask ORBIT to change, explain or fix the pricing you are editing. Its changes show as a diff that you accept or reject.',
  },
  'orbit-pricing-suggestions': {
    area: 'ORBIT',
    name: 'Pricing suggestions',
    description:
      'Describe your product and ORBIT suggests a pricing for it (plans, features, usage limits, add-ons and prices), or what to change in the one you are editing, following a published SaaS pricing design method. Also in the ORBIT chat.',
  },
  'orbit-voice-input': {
    area: 'ORBIT',
    name: 'Voice input',
    description:
      'Dictate your messages to ORBIT with the microphone, in the chat and in the pricing editor. An AI model transcribes your voice in this browser, so the audio never leaves your device. SPHERE asks before downloading it (about 45 to 100 MB), and Settings → Voice input chooses it, deletes it or turns voice input off.',
  },
  'ai-models': {
    area: 'ORBIT, HARVEY and A-MINT',
    name: 'AI models',
    description:
      'Connect providers you trust through any OpenAI-compatible API (OpenAI, Claude, Gemini, Groq, OpenRouter...) with your own API keys in Settings → AI models, and choose which of their models, and how much reasoning, ORBIT, HARVEY and A-MINT use.',
  },
} satisfies Record<string, BetaFeature>;

export type BetaFeatureKey = keyof typeof BETA_FEATURES;
