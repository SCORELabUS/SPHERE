import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALPHA, BETA, fakeAiModelsApi, features, uses } from '../../../../test/fake-ai-models';

const session = vi.hoisted(() => ({ beta: true, fetch: (() => undefined) as any }));
vi.mock('../../auth/hooks/useAuth', () => ({
  useAuth: () => ({
    authUser: { isAuthenticated: true, user: { username: 'ana' } },
    fetchWithInterceptor: (url: string, init: RequestInit) => session.fetch(url, init),
  }),
}));
vi.mock('../../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => session.beta }));

const { AiModelsProvider } = await import('../../ai-models/contexts/aiModelsProvider');
const { useAiModels } = await import('../../ai-models/hooks/useAiModels');
const { useHarveyModel } = await import('./useHarveyModel');
const { resetHarveyHealthForTests } = await import('../utils');

const QUESTION = { question: 'Which plan?', pricing_urls: [], pricing_yamls: [] };
const WITH_PAGE = { ...QUESTION, pricing_urls: [{ id: '1', url: 'https://example.com/pricing' }] };
const YES = () => Response.json({ status: 'UP', features: ['user-llm-provider'] });
const NO = () => Response.json({ status: 'UP', features: [] });

describe('asking HARVEY with the user’s models', () => {
  let view: ReactTestRenderer;
  let health: Record<string, () => Response>;
  let chat: () => Response;
  const harvey = vi.fn(async (url: string, init?: RequestInit) =>
    init ? chat() : health[String(url).replace(/^.*(?=\/health)/, '')]()
  );
  const hook: { ask: ReturnType<typeof useHarveyModel>['ask'] | null; models: ReturnType<typeof useAiModels> | null } = {
    ask: null,
    models: null,
  };

  function Probe() {
    hook.ask = useHarveyModel().ask;
    hook.models = useAiModels();
    return null;
  }

  beforeEach(() => {
    session.beta = true;
    health = { '/health': YES, '/health/a-mint': YES };
    chat = () => Response.json({ answer: 'PRO' });
    harvey.mockClear();
    resetHarveyHealthForTests();
    vi.stubGlobal('fetch', harvey);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  async function render(assignments: Parameters<typeof features>[0] = {}) {
    const api = fakeAiModelsApi({ providers: [ALPHA, BETA], features: features(assignments) });
    session.fetch = api.fetch;
    await act(async () => {
      view = create(
        <AiModelsProvider>
          <Probe />
        </AiModelsProvider>
      );
    });
    return api;
  }
  const ask = (request: Parameters<NonNullable<typeof hook.ask>>[0] = QUESTION) => hook.ask!(request);
  const tokens = () =>
    harvey.mock.calls
      .filter(([url]) => String(url).endsWith('/chat'))
      .map(([, init]) => init!.headers as Record<string, string>)
      .map(headers => [headers['X-Harvey-Provider-Token'], headers['X-Amint-Provider-Token']]);
  const healthChecks = () => harvey.mock.calls.filter(([, init]) => !init).length;

  const HARVEY_ALPHA = 'sph_ait_sphere/harvey:alpha:gpt-6-luna';
  const AMINT_BETA = 'sph_ait_sphere/a-mint:beta:openai/gpt-oss-120b';

  it('asks as always without beta features', async () => {
    session.beta = false;
    const api = await render({ harvey: uses(ALPHA) });
    expect(await ask()).toEqual({ answer: 'PRO' });
    expect(api.calls).toHaveLength(0);
    expect(tokens()).toEqual([[undefined, undefined]]);
  });

  it('sends the session of each feature that uses a model of the user’s, apart from the other', async () => {
    await render({ orbit: uses(ALPHA) });
    await ask(WITH_PAGE);
    expect(healthChecks()).toBe(0);
    await act(async () => hook.models!.assign({ feature: 'sphere/a-mint', providerId: 'beta', model: 'openai/gpt-oss-120b' }));
    await ask(WITH_PAGE);
    await act(async () => hook.models!.assign({ feature: 'sphere/harvey', providerId: 'alpha', model: 'gpt-6-luna' }));
    await ask(WITH_PAGE);
    expect(tokens()).toEqual([[undefined, undefined], [undefined, AMINT_BETA], [HARVEY_ALPHA, AMINT_BETA]]);
  });

  it('opens A-MINT’s session only for a question with a page to read', async () => {
    const api = await render({ harvey: uses(ALPHA), amint: uses(BETA) });
    await ask();
    await ask({ ...QUESTION, question: 'Compare it with https://example.com/pricing' });
    expect(tokens()).toEqual([[HARVEY_ALPHA, undefined], [HARVEY_ALPHA, AMINT_BETA]]);
    expect(api.of('POST', '/ai-models/sessions').map(call => call.body.features)).toEqual([
      ['sphere/harvey'],
      ['sphere/harvey', 'sphere/a-mint'],
    ]);
  });

  it('shows the model that answers when it was changed in another tab', async () => {
    const api = await render();
    api.assign('sphere/harvey', uses(BETA));
    await act(async () => void (await ask()));
    expect(hook.models!.settings!.features[1].assignment).toEqual(uses(BETA));
  });

  it('never sends what is meant for the user’s model to a version that would use SPHERE’s', async () => {
    await render({ harvey: uses(ALPHA), amint: uses(BETA) });
    // An older HARVEY has no address for A-MINT.
    health['/health/a-mint'] = () => new Response('', { status: 404 });
    await expect(ask(WITH_PAGE)).rejects.toMatchObject({
      feature: 'sphere/a-mint',
      message: 'A-MINT on this server cannot use your own models yet.',
    });
    // Without a page, A-MINT has nothing to do with it.
    await ask();
    expect(tokens()).toEqual([[HARVEY_ALPHA, undefined]]);

    resetHarveyHealthForTests();
    health['/health'] = NO;
    await expect(ask()).rejects.toMatchObject({ feature: 'sphere/harvey' });
    health['/health'] = () => new Response('', { status: 502 });
    await expect(ask()).rejects.toThrow('HARVEY is not answering');
    expect(tokens()).toHaveLength(1);
  });

  it('tells whose model failed, and asks no other', async () => {
    const failure = 'Your model "Beta · openai/gpt-oss-120b" did not answer: the provider rejected the API key.';
    await render({ amint: uses(BETA) });
    chat = () => Response.json({ detail: failure, feature: 'sphere/a-mint' }, { status: 502 });
    await expect(ask(WITH_PAGE)).rejects.toMatchObject({ name: 'Error', message: failure, feature: 'sphere/a-mint' });
    expect(tokens()).toHaveLength(1);

    // SPHERE's own model failed: there is nothing of the user's to change.
    chat = () => Response.json({ detail: 'Planning failed' }, { status: 500 });
    const { OwnModelError } = await import('./useHarveyModel');
    await expect(ask(WITH_PAGE)).rejects.not.toBeInstanceOf(OwnModelError);

    await act(async () => hook.models!.assign({ feature: 'sphere/harvey', providerId: 'alpha', model: 'gpt-6-luna' }));
    chat = () => Response.json({ detail: failure }, { status: 502 });
    await expect(ask()).rejects.toMatchObject({ feature: 'sphere/harvey' });
  });
});
