import type { AiAssignment, AiFeature, AiProvider, AiSettings } from '../src/modules/ai-models/utils/ai-models';

export const provider = (changes: Partial<AiProvider> = {}): AiProvider => ({
  id: 'alpha',
  name: 'Alpha',
  type: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: { last4: '1234', readable: true },
  models: ['gpt-6-luna'],
  reasoning: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  updatedAt: '2026-12-25T10:00:00Z',
  ...changes,
});

export const ALPHA = provider();
export const BETA = provider({
  id: 'beta',
  name: 'Beta',
  type: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  apiKey: { last4: '9876', readable: true },
  models: ['openai/gpt-oss-120b'],
  reasoning: ['none', 'low', 'medium', 'high', 'xhigh'],
});

export const uses = (from: AiProvider, changes: Partial<AiAssignment> = {}): AiAssignment => ({
  own: true,
  providerId: from.id,
  model: from.models[0],
  reasoning: 'default',
  ...changes,
});

const FEATURES: AiFeature[] = [
  { id: 'sphere/orbit', name: 'ORBIT', description: 'Manages.', needs: ['tools', 'json'], limit: '10 messages an hour', assignment: null },
  { id: 'sphere/harvey', name: 'HARVEY', description: 'Answers.', needs: ['json'], limit: null, assignment: null },
  { id: 'sphere/a-mint', name: 'A-MINT', description: 'Reads pages.', needs: ['json'], limit: null, assignment: null },
];

/** SPHERE's features, with what each of the named ones uses. */
export const features = (assignments: { orbit?: AiAssignment; harvey?: AiAssignment; amint?: AiAssignment } = {}): AiFeature[] =>
  FEATURES.map((feature, index) => ({
    ...feature,
    assignment: [assignments.orbit, assignments.harvey, assignments.amint][index] ?? null,
  }));

export const settings = (changes: Partial<AiSettings> = {}): AiSettings => ({
  available: true,
  providers: [],
  features: features(),
  maxProviders: 20,
  ...changes,
});

export type FakeCall = { method: string; path: string; body: any; headers: Record<string, string> };

/** SPHERE's API for the user's AI models, kept in memory; `answers` stands in for any path. */
export function fakeAiModelsApi(initial: Partial<AiSettings> = {}, answers: Record<string, (call: FakeCall) => Response> = {}) {
  const state = settings(initial);
  const calls: FakeCall[] = [];
  let added = 0;
  const assignmentOf = (id: string) => state.features.find(feature => feature.id === id)?.assignment ?? null;
  const assign = (id: string, assignment: AiAssignment | null) => {
    state.features = state.features.map(feature => (feature.id === id ? { ...feature, assignment } : feature));
  };
  const fetchFake = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const path = String(url).replace(/^.*\/api\/v1/, '').replace('/users/me/settings/ai-models', '/ai-models');
    const call: FakeCall = {
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    if (answers[path]) return answers[path](call);
    let extra = {};
    if (path === '/ai-models/assignments') {
      const { feature, providerId, model, reasoning } = call.body;
      const before = assignmentOf(feature);
      if (providerId === null) assign(feature, before && { ...before, own: false });
      else {
        assign(feature, { own: true, providerId, model, reasoning: reasoning ?? before?.reasoning ?? 'default' });
        state.providers = state.providers.map(saved =>
          saved.id === providerId ? { ...saved, models: [model, ...saved.models.filter(other => other !== model)] } : saved
        );
      }
    } else if (path === '/ai-models/sessions') {
      const sessions = call.body.features.map((id: string) => {
        const { own, providerId, model } = assignmentOf(id) ?? {};
        return [id, own ? { token: `sph_ait_${id}:${providerId}:${model}`, expiresAt: '' } : null];
      });
      return Response.json({ sessions: Object.fromEntries(sessions) });
    } else if (path.startsWith('/ai-models/providers')) {
      const id = path.split('/')[3] ?? `new-${++added}`;
      const { apiKey, ...fields } = call.body ?? {};
      const key = apiKey === undefined ? {} : { apiKey: apiKey ? { last4: apiKey.slice(-4), readable: true } : null };
      if (call.method === 'POST') {
        state.providers = [...state.providers, provider({ models: [], ...fields, id, ...key })];
        extra = { providerId: id };
      } else if (call.method === 'DELETE') {
        state.providers = state.providers.filter(saved => saved.id !== id);
        for (const feature of state.features) if (feature.assignment?.providerId === id) assign(feature.id, null);
      } else {
        state.providers = state.providers.map(saved => (saved.id === id ? { ...saved, ...fields, ...key } : saved));
      }
    }
    return Response.json({ ...state, ...extra });
  };
  return {
    state,
    calls,
    assign,
    fetch: fetchFake,
    of: (method: string, path: string) => calls.filter(call => call.method === method && call.path === path),
  };
}
