import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALPHA, BETA, fakeAiModelsApi, features, provider, uses } from '../../../../test/fake-ai-models';

const session = vi.hoisted(() => ({ fetch: (() => undefined) as any }));
vi.mock('../../auth/hooks/useAuth', () => ({
  // A new client on every render, as when the session token is renewed.
  useAuth: () => ({
    authUser: { isAuthenticated: true, user: { username: 'ana' } },
    fetchWithInterceptor: (url: string, init: RequestInit) => session.fetch(url, init),
  }),
}));
const beta = vi.hoisted(() => ({ voice: true }));
vi.mock('../../beta/hooks/useBetaFeatures', () => ({
  useBetaFeature: (feature: string) => feature !== 'orbit-voice-input' || beta.voice,
}));
// Its own tests are in VoiceInputSection.test.tsx: it reads what the browser stores.
vi.mock('./VoiceInputSection', () => ({ default: () => <section data-voice-input>Voice input</section> }));

const { AiModelsProvider } = await import('../../ai-models/contexts/aiModelsProvider');
const { default: SphereSelect } = await import('../../core/components/SphereSelect');
const { resetHarveyHealthForTests } = await import('../../harvey/utils');
const { default: AiModelsSection } = await import('./AiModelsSection');

const text = (node: ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : text(child))).join('');
const CLAUDE_MODELS = {
  ok: true,
  latencyMs: 85,
  models: [
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
    { id: 'claude-haiku-5-5', reasoning: [] },
    { id: 'no-tools', tools: false, reasoning: ['low', 'high'] },
  ],
};
const YES = () => Response.json({ features: ['user-llm-provider'] });

describe('Settings → AI models', () => {
  let view: ReactTestRenderer;
  let api: ReturnType<typeof fakeAiModelsApi>;
  let check: () => Response;
  let trial: unknown;
  /** The settings cannot be read. */
  let failing: boolean;
  let health: Record<string, () => Response>;
  const onDirty = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('fetch', async (url: string) => health[String(url).replace(/^.*(?=\/health)/, '')]());
    health = { '/health': YES, '/health/a-mint': YES };
    check = () => Response.json(CLAUDE_MODELS);
    trial = { ok: true, latencyMs: 85, tools: true, json: true };
    onDirty.mockClear();
    beta.voice = true;
    failing = false;
    resetHarveyHealthForTests();
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  async function render(initial: Parameters<typeof fakeAiModelsApi>[0] = {}, props: { atVoiceInput?: boolean } = {}, scrolled = vi.fn()) {
    api = fakeAiModelsApi(initial, {
      '/ai-models/providers/check': () => check(),
      '/ai-models/assignments/test': () => Response.json(trial),
    });
    if (!failing) session.fetch = api.fetch;
    await act(async () => {
      view = create(
        <AiModelsProvider>
          <AiModelsSection onDirtyChange={onDirty} {...props} />
        </AiModelsProvider>,
        { createNodeMock: element => ({ scrollIntoView: () => scrolled(element.props) }) }
      );
    });
  }
  const buttons = (label: string) =>
    view.root.findAll(node => node.type === 'button' && (text(node).trim() === label || node.props['aria-label'] === label));
  const button = (label: string) => {
    const found = buttons(label);
    expect(found, `button "${label}"`).toHaveLength(1);
    return found[0];
  };
  const click = async (label: string) => {
    await act(async () => void (await button(label).props.onClick()));
  };
  const field = (id: string) => view.root.find(node => node.type === 'input' && node.props.id === id);
  const type = async (id: string, value: string) => {
    await act(async () => field(id).props.onChange({ target: { value } }));
  };
  const select = (label: string) => view.root.findAllByType(SphereSelect).find(node => node.props['aria-label'] === label)!;
  const pick = async (label: string, value: string) => {
    await act(async () => select(label).props.onValueChange(value));
  };
  const levelsOf = (label: string) => {
    const [, levels] = select(label).props.children;
    return levels.map((option: any) => option.key);
  };
  const sphereSwitch = (name: string) => button(`Use SPHERE’s model for ${name}`);
  const usesSphere = () => ['ORBIT', 'HARVEY', 'A-MINT'].map(name => sphereSwitch(name).props['aria-checked']);
  const options = () => view.root.findAll(node => node.type === 'li' && node.props.role === 'option');
  const assigned = () => api.of('PUT', '/ai-models/assignments').map(call => call.body);

  it('starts with SPHERE’s model in every feature, each with what it does and its limit', async () => {
    await render();
    expect(usesSphere()).toEqual([true, true, true]);
    const page = text(view.root);
    for (const line of ['Manages.', 'Answers.', 'Reads pages.', 'Limit: 10 messages an hour']) expect(page).toContain(line);
    expect(page.match(/No set limit/g)).toHaveLength(2);
    // Nothing is asked of any provider until it is needed.
    expect(api.of('POST', '/ai-models/providers/check')).toHaveLength(0);
  });

  const voice = () => view.root.findAll(node => node.props['data-voice-input'] !== undefined);

  it('ends with voice input, after the features and apart from their providers', async () => {
    await render();
    const page = text(view.root);
    expect(voice()).toHaveLength(1);
    expect(page.indexOf('Voice input')).toBeGreaterThan(page.indexOf('What each feature uses'));
    expect(page.endsWith('Voice input')).toBe(true);
  });

  it('keeps voice input when the providers cannot be loaded, and leaves it out without its beta', async () => {
    failing = true;
    session.fetch = async () => Response.json({ error: 'Down' }, { status: 500 });
    await render();
    expect(view.root.findAll(node => node.props.role === 'alert')).toHaveLength(1);
    expect(voice()).toHaveLength(1);
    act(() => view.unmount());

    failing = false;
    beta.voice = false;
    await render();
    expect(voice()).toHaveLength(0);
  });

  it('opens at voice input only when a link about it asks for it', async () => {
    const scrolled = vi.fn();
    await render({}, {}, scrolled);
    expect(scrolled).not.toHaveBeenCalled();
    act(() => view.unmount());

    await render({}, { atVoiceInput: true }, scrolled);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.calls[0][0].className).toContain('scroll-mt');
  });

  it('connects a provider with its key alone, and never shows the key', async () => {
    await render();
    await click('Add a provider');
    expect(buttons('Save provider')).toHaveLength(0);
    await click('Claude');
    expect(button('Save provider').props.disabled).toBe(true);
    await type('ai-provider-key', 'sk-ant-key-5678');
    expect(onDirty).toHaveBeenLastCalledWith(true);

    await click('Test connection');
    expect(api.of('POST', '/ai-models/providers/check')[0].body).toEqual({
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-key-5678',
    });
    expect(text(view.root)).toContain('It answered in 85 ms, with 3 models to choose from.');

    await click('Save provider');
    expect(api.of('POST', '/ai-models/providers')[0].body).toEqual({
      name: 'Claude',
      type: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-key-5678',
    });
    expect(onDirty).toHaveBeenLastCalledWith(false);
    expect(text(view.root)).toContain('Not in use');
    expect(JSON.stringify(view.toJSON())).not.toContain('sk-ant-key-5678');
    expect(usesSphere()).toEqual([true, true, true]);
  });

  it('gives each feature its own provider, model and reasoning', async () => {
    await render({ providers: [ALPHA, BETA] });
    await click('Use SPHERE’s model for A-MINT');
    // Turning it off changes nothing until something is chosen.
    expect(assigned()).toEqual([]);
    expect(button('Use it for A-MINT').props.disabled).toBe(true);
    expect(text(view.root)).toContain('In use until you pick one of yours');
    await pick('Provider for A-MINT', 'beta');
    expect(api.of('POST', '/ai-models/providers/check').map(call => call.body)).toEqual([{ providerId: 'beta' }]);
    // The model picked last of that provider, to change it or not.
    expect(field('ai-model-sphere/a-mint').props.value).toBe('openai/gpt-oss-120b');
    await act(async () => field('ai-model-sphere/a-mint').props.onFocus());
    await type('ai-model-sphere/a-mint', 'opus');
    await act(async () => options()[0].props.onClick());
    await pick('Reasoning for A-MINT', 'high');
    expect(onDirty).toHaveBeenLastCalledWith(true);
    await click('Use it for A-MINT');

    await click('Use SPHERE’s model for ORBIT');
    await pick('Provider for ORBIT', 'alpha');
    await click('Use it for ORBIT');

    expect(assigned()).toEqual([
      { feature: 'sphere/a-mint', providerId: 'beta', model: 'claude-opus-5-6', reasoning: 'high' },
      { feature: 'sphere/orbit', providerId: 'alpha', model: 'gpt-6-luna', reasoning: 'default' },
    ]);
    expect(usesSphere()).toEqual([false, true, false]);
    expect(onDirty).toHaveBeenLastCalledWith(false);
    expect(text(view.root)).toContain('Used by ORBIT');
    expect(text(view.root)).toContain('Used by A-MINT');
    expect(text(view.root).match(/Your provider’s limits apply/g)).toHaveLength(2);
  });

  it('goes back to SPHERE’s model and to the choice before it with one click each', async () => {
    await render({ providers: [ALPHA], features: features({ harvey: uses(ALPHA, { reasoning: 'low' }) }) });
    await click('Use SPHERE’s model for HARVEY');
    expect(usesSphere()).toEqual([true, true, true]);
    await click('Use SPHERE’s model for HARVEY');
    expect(assigned()).toEqual([
      { feature: 'sphere/harvey', providerId: null },
      { feature: 'sphere/harvey', providerId: 'alpha', model: 'gpt-6-luna', reasoning: 'low' },
    ]);
  });

  it('offers to connect a provider where there is none, and takes it once it is there', async () => {
    await render();
    await click('Use SPHERE’s model for ORBIT');
    expect(text(view.root)).toContain('You have no providers yet.');
    await click('Connect one');
    await click('Other');
    await type('ai-provider-url', 'https://llm.example.com/v1');
    await click('Save provider');
    expect(select('Provider for ORBIT').props.value).toBe('new-1');
    await type('ai-model-sphere/orbit', 'my-model');
    await click('Use it for ORBIT');
    expect(assigned()).toEqual([{ feature: 'sphere/orbit', providerId: 'new-1', model: 'my-model', reasoning: 'default' }]);
  });

  it('offers only the reasoning the model takes, and drops one the next model lacks', async () => {
    await render({ providers: [ALPHA], features: features({ orbit: uses(ALPHA, { reasoning: 'max' }) }) });
    expect(levelsOf('Reasoning for ORBIT')).toEqual(ALPHA.reasoning);
    await act(async () => void (await button('Test Alpha').props.onClick()));
    await type('ai-model-sphere/orbit', 'no-tools');
    expect(levelsOf('Reasoning for ORBIT')).toEqual(['low', 'high']);
    expect(select('Reasoning for ORBIT').props.value).toBe('default');
    await type('ai-model-sphere/orbit', 'claude-haiku-5-5');
    expect(select('Reasoning for ORBIT').props.disabled).toBe(true);
    expect(text(view.root)).toContain('This model has no levels to choose.');
    // One typed that the provider does not list: whatever the provider documents.
    await type('ai-model-sphere/orbit', 'brand-new');
    expect(levelsOf('Reasoning for ORBIT')).toEqual(ALPHA.reasoning);
    await click('Cancel');
    expect(field('ai-model-sphere/orbit').props.value).toBe('gpt-6-luna');
    expect(select('Reasoning for ORBIT').props.value).toBe('max');
  });

  it('marks the models without tools only for a feature that needs them', async () => {
    await render({ providers: [ALPHA], features: features({ orbit: uses(ALPHA), harvey: uses(ALPHA) }) });
    await act(async () => void (await button('Test Alpha').props.onClick()));
    await act(async () => field('ai-model-sphere/orbit').props.onFocus());
    expect(options().map(text)).toContain('no-toolsNo tools');
    await act(async () => field('ai-model-sphere/orbit').props.onBlur());
    await act(async () => field('ai-model-sphere/harvey').props.onFocus());
    expect(options().map(text)).toContain('no-tools');
  });

  it('takes a model typed by hand when the provider lists none', async () => {
    check = () => Response.json({ ok: false, reason: 'no_model_list', message: 'It gave no list of models.' });
    await render({ providers: [provider({ models: [] })] });
    await click('Use SPHERE’s model for HARVEY');
    expect(text(view.root)).toContain('It gave no list of models. You can type the model.');
    await type('ai-model-sphere/harvey', ' my-model ');
    await click('Use it for HARVEY');
    expect(assigned()[0]).toMatchObject({ providerId: 'alpha', model: 'my-model' });
  });

  it('tries the model as the feature will use it before it is saved', async () => {
    await render({ providers: [ALPHA], features: features({ orbit: uses(ALPHA) }) });
    await pick('Reasoning for ORBIT', 'xhigh');
    trial = { ok: true, latencyMs: 85, tools: false, json: true, reasoning: 'refused' };
    await click('Test the model for ORBIT');
    expect(api.of('POST', '/ai-models/assignments/test')[0].body).toEqual({
      feature: 'sphere/orbit',
      providerId: 'alpha',
      model: 'gpt-6-luna',
      reasoning: 'xhigh',
    });
    expect(text(view.root)).toContain('did not call the tool SPHERE tried, so ORBIT may not work with it');
    expect(text(view.root)).toContain('does not take the reasoning “Extra high”');
    expect(assigned()).toEqual([]);
  });

  it('says which feature this server cannot give the user’s models to, and lets the rest', async () => {
    health['/health/a-mint'] = () => new Response('', { status: 404 });
    await render({ providers: [ALPHA] });
    expect(text(view.root)).toContain('A-MINT on this server cannot use your own models yet.');
    expect(['ORBIT', 'HARVEY', 'A-MINT'].map(name => sphereSwitch(name).props.disabled)).toEqual([false, false, true]);
  });

  it('warns what a provider is used by before removing it, and those go back to SPHERE’s model', async () => {
    await render({ providers: [ALPHA, BETA], features: features({ orbit: uses(ALPHA), harvey: uses(BETA), amint: uses(ALPHA) }) });
    await click('Remove Alpha');
    expect(text(view.root)).toContain('It is used by ORBIT and A-MINT, which will go back to SPHERE’s model.');
    expect(api.of('DELETE', '/ai-models/providers/alpha')).toHaveLength(0);
    await click('Remove');
    expect(api.of('DELETE', '/ai-models/providers/alpha')).toHaveLength(1);
    expect(usesSphere()).toEqual([true, false, true]);
    expect(buttons('Edit Alpha')).toHaveLength(0);
  });

  it('edits a provider and keeps its key, unless it moves to another address', async () => {
    await render({ providers: [ALPHA, BETA] });
    await click('Edit Beta');
    expect(button('Save changes').props.disabled).toBe(true);
    await type('ai-provider-name', 'Fast one');
    await click('Test connection');
    expect(api.of('POST', '/ai-models/providers/check')[0].body).toEqual({ baseUrl: BETA.baseUrl, providerId: 'beta' });
    await click('Save changes');
    expect(api.of('PUT', '/ai-models/providers/beta')[0].body).toEqual({ name: 'Fast one', type: 'groq', baseUrl: BETA.baseUrl });

    await click('Edit Fast one');
    await click('Mistral');
    expect(button('Save changes').props.disabled).toBe(true);
    await type('ai-provider-key', 'mistral-key-4444');
    await click('Save changes');
    expect(api.of('PUT', '/ai-models/providers/beta')[1].body).toMatchObject({
      baseUrl: 'https://api.mistral.ai/v1',
      apiKey: 'mistral-key-4444',
    });
  });

  it('does not take an emptied box for a key removed', async () => {
    await render({ providers: [provider({ type: 'custom', baseUrl: 'https://llm.example.com/v1' })] });
    await click('Edit Alpha');
    await click('Replace');
    await type('ai-provider-key', 'x');
    await type('ai-provider-key', '');
    expect(button('Save changes').props.disabled).toBe(true);
    await click('Keep the saved key');
    // Removing it is something one says.
    await act(async () => void button('Remove').props.onClick());
    await click('Save changes');
    expect(api.of('PUT', '/ai-models/providers/alpha')[0].body.apiKey).toBeNull();
  });

  it('says a provider is already connected instead of asking for its key twice', async () => {
    await render({ providers: [ALPHA] });
    await click('Add a provider');
    await click('OpenAI');
    expect(text(view.root)).toContain('Alpha is already connected to this address');
    expect(field('ai-provider-name').props.placeholder).toBe('OpenAI');
  });

  it('stops offering a model in the chats, but never one in use', async () => {
    const two = provider({ models: ['gpt-6-luna', 'gpt-6.2-sol'] });
    await render({ providers: [two], features: features({ orbit: uses(two) }) });
    expect(buttons('Stop offering gpt-6-luna')).toHaveLength(0);
    await click('Stop offering gpt-6.2-sol');
    expect(api.of('PUT', '/ai-models/providers/alpha')[0].body).toEqual({ models: ['gpt-6-luna'] });
  });

  it('says when keys cannot be stored or read, with SPHERE’s model still one click away', async () => {
    const locked = provider({ apiKey: { last4: '1234', readable: false } });
    await render({ available: false, providers: [locked], features: features({ orbit: uses(locked) }) });
    expect(text(view.root)).toContain('not set up to store API keys');
    expect(text(view.root)).toContain('can no longer read its key');
    expect(buttons('Add a provider')).toHaveLength(0);
    expect(sphereSwitch('HARVEY').props.disabled).toBe(true);
    await click('Use SPHERE’s model for ORBIT');
    expect(usesSphere()).toEqual([true, true, true]);
  });

  it('gives everything clickable a pointer', async () => {
    await render({ providers: [provider({ models: ['gpt-6-luna', 'b'] }), BETA], features: features({ orbit: uses(ALPHA) }) });
    await act(async () => void (await button('Test Alpha').props.onClick()));
    await click('Remove Beta');
    await click('Edit Alpha');
    await type('ai-model-sphere/orbit', '');
    const clickable = view.root.findAll(node => node.type === 'button' || (node.type === 'li' && node.props.role === 'option'));
    expect(options().length).toBeGreaterThan(0);
    for (const node of clickable) {
      if (node.props.role === 'combobox') continue;
      expect(String(node.props.className), text(node)).toContain('cursor-pointer');
    }
  });
});
