import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALPHA, BETA, fakeAiModelsApi, features, provider, uses } from '../../../test/fake-ai-models';

const session = vi.hoisted(() => ({ user: 'ana' as string | null, beta: true, fetch: (() => undefined) as any }));
vi.mock('../auth/hooks/useAuth', () => ({
  // A new client on every render, as when the session token is renewed.
  useAuth: () => ({
    authUser: { isAuthenticated: session.user !== null, user: session.user ? { username: session.user } : null },
    fetchWithInterceptor: (url: string, init: RequestInit) => session.fetch(url, init),
  }),
}));
vi.mock('../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => session.beta }));

const { AiModelsProvider } = await import('./contexts/aiModelsProvider');
const { useAiModels } = await import('./hooks/useAiModels');
const { default: AiModelPicker } = await import('./components/ai-model-picker');
const { default: AiModelSwitch } = await import('./components/ai-model-switch');
const { default: SphereSelect } = await import('../core/components/SphereSelect');

const text = (node: ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : text(child))).join('');

describe('AI models in the chats', () => {
  let view: ReactTestRenderer;
  let api: ReturnType<typeof fakeAiModelsApi>;
  let page: EventTarget;
  const open = vi.fn();
  const switched = vi.fn();
  const context: { current: ReturnType<typeof useAiModels> | null } = { current: null };

  beforeEach(() => {
    session.user = 'ana';
    session.beta = true;
    page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', { open });
    open.mockClear();
    switched.mockClear();
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function Probe() {
    context.current = useAiModels();
    return null;
  }
  async function render(initial: Parameters<typeof fakeAiModelsApi>[0], answers?: Parameters<typeof fakeAiModelsApi>[1]) {
    api = fakeAiModelsApi(initial, answers);
    session.fetch = api.fetch;
    await act(async () => {
      view = create(
        <AiModelsProvider>
          <Probe />
          <AiModelPicker feature="sphere/orbit" />
          <AiModelPicker feature="sphere/orbit" />
          <AiModelPicker feature="sphere/harvey" />
          <AiModelSwitch feature="sphere/orbit" onSwitched={switched} />
        </AiModelsProvider>
      );
    });
  }
  const pickers = () => view.root.findAllByType(SphereSelect);
  const optionsOf = (picker: ReactTestInstance) => {
    const labels: string[] = [];
    const visit = (child: any) => {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type === 'option') labels.push(child.props.children);
    };
    visit(picker.props.children);
    return labels;
  };
  const buttonLabels = () => view.root.findAllByType('button').map(text);
  const button = (label: string) => view.root.find(node => node.type === 'button' && text(node) === label);

  it('asks for nothing and shows nothing without beta features or a session', async () => {
    session.beta = false;
    await render({ providers: [ALPHA] });
    session.user = null;
    session.beta = true;
    await act(async () =>
      view.update(
        <AiModelsProvider>
          <AiModelPicker feature="sphere/orbit" />
        </AiModelsProvider>
      )
    );
    expect(api.calls).toHaveLength(0);
    expect(pickers()).toHaveLength(0);
  });

  it('shows the model of its feature, and changes it in every chat of that feature and in no other', async () => {
    await render({ providers: [ALPHA, BETA], features: features({ orbit: uses(ALPHA, { reasoning: 'high' }), harvey: uses(BETA) }) });
    expect(api.of('GET', '/ai-models')).toHaveLength(1);
    const values = () => pickers().map(picker => picker.props.value);
    expect(values()).toEqual(['alpha gpt-6-luna', 'alpha gpt-6-luna', 'beta openai/gpt-oss-120b']);
    expect(optionsOf(pickers()[0])).toEqual([
      'SPHERE’s model',
      'Alpha · gpt-6-luna',
      'Beta · openai/gpt-oss-120b',
      'Manage AI models…',
    ]);

    await act(async () => pickers()[0].props.onValueChange('beta openai/gpt-oss-120b'));
    // The reasoning is the feature's: a quick change leaves it to the API.
    expect(api.of('PUT', '/ai-models/assignments').map(call => call.body)).toEqual([
      { feature: 'sphere/orbit', providerId: 'beta', model: 'openai/gpt-oss-120b' },
    ]);
    expect(values()).toEqual(Array(3).fill('beta openai/gpt-oss-120b'));

    await act(async () => pickers()[1].props.onValueChange(''));
    expect(api.of('PUT', '/ai-models/assignments')[1].body).toEqual({ feature: 'sphere/orbit', providerId: null });
    expect(values()).toEqual(['', '', 'beta openai/gpt-oss-120b']);
  });

  it('shows a model in use whose key can no longer be read, without offering it to the rest', async () => {
    const locked = provider({ apiKey: { last4: '1234', readable: false } });
    await render({ available: false, providers: [locked], features: features({ orbit: uses(locked) }) });
    // HARVEY's chat uses SPHERE's and could pick nothing else here.
    expect(pickers().map(picker => picker.props.value)).toEqual(['alpha gpt-6-luna', 'alpha gpt-6-luna']);
  });

  it('opens the settings in another tab, so the conversation stays', async () => {
    await render({});
    expect(optionsOf(pickers()[0])).toEqual(['SPHERE’s model', 'Use your own model…']);
    await act(async () => pickers()[0].props.onValueChange('manage'));
    expect(open).toHaveBeenCalledWith('/me/settings?section=ai-models', '_blank', 'noopener');
    expect(api.of('PUT', '/ai-models/assignments')).toHaveLength(0);
  });

  it('hides where no model can be saved', async () => {
    await render({ available: false });
    expect(pickers()).toHaveLength(0);
  });

  it('reads the models again when the user comes back from another tab', async () => {
    vi.useFakeTimers();
    await render({ providers: [ALPHA] });
    api.state.providers = [ALPHA, BETA];
    await act(async () => void page.dispatchEvent(new Event('visibilitychange')));
    expect(api.of('GET', '/ai-models')).toHaveLength(1);
    vi.advanceTimersByTime(6_000);
    await act(async () => void page.dispatchEvent(new Event('visibilitychange')));
    expect(context.current!.settings!.providers).toHaveLength(2);
  });

  it('says when the change fails, and keeps the model in use', async () => {
    await render(
      { providers: [ALPHA], features: features({ orbit: uses(ALPHA) }) },
      { '/ai-models/assignments': () => Response.json({ error: 'You have no such provider.' }, { status: 404 }) }
    );
    await act(async () => pickers()[0].props.onValueChange(''));
    expect(pickers()[0].props.value).toBe('alpha gpt-6-luna');
    expect(view.root.findAll(node => node.props.role === 'alert').map(text)).toContain('You have no such provider.');
  });

  it('offers the other models after a failure, and asks again only once the user picks one', async () => {
    await render({ providers: [ALPHA, BETA], features: features({ orbit: uses(ALPHA) }) });
    expect(text(view.root)).toContain('Switch ORBIT’s model and try again:');
    expect(buttonLabels()).toEqual(expect.arrayContaining(['SPHERE’s model', 'Beta · openai/gpt-oss-120b']));
    expect(switched).not.toHaveBeenCalled();

    await act(async () => button('Beta · openai/gpt-oss-120b').props.onClick());
    expect(api.of('PUT', '/ai-models/assignments')[0].body).toMatchObject({ feature: 'sphere/orbit', providerId: 'beta' });
    expect(switched).toHaveBeenCalledTimes(1);
  });

  it('does not ask again when the change fails', async () => {
    await render(
      { providers: [ALPHA], features: features({ orbit: uses(ALPHA) }) },
      { '/ai-models/assignments': () => Response.json({ error: 'No connection' }, { status: 500 }) }
    );
    await act(async () => button('SPHERE’s model').props.onClick());
    expect(switched).not.toHaveBeenCalled();
    expect(text(view.root)).toContain('No connection');
  });
});
