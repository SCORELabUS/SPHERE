import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALPHA, BETA, fakeAiModelsApi, features, uses, type FakeCall } from '../../../test/fake-ai-models';

const session = vi.hoisted(() => ({ fetch: (() => undefined) as any }));
vi.mock('../auth/hooks/useAuth', () => {
  // Stable across renders, as the real one is.
  const auth = {
    authUser: { isAuthenticated: true, user: { username: 'ana' } },
    fetchWithInterceptor: (url: string, init: RequestInit) => session.fetch(url, init),
  };
  return { useAuth: () => auth };
});
vi.mock('../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => true }));
vi.mock('../organization/hooks/useOrganization', () => ({ useOrganization: () => ({ refresh: () => undefined }) }));
vi.mock('../core/components/harvey-chat/harvey-chat-message', () => ({
  default: ({ message, children }: { message: { role: string; content: string }; children?: React.ReactNode }) => (
    <div data-role={message.role}>
      <p>{message.content}</p>
      {children}
    </div>
  ),
}));
vi.mock('./components/orbit-activity', () => ({ default: () => null }));
vi.mock('./components/orbit-logo', () => ({ default: () => null }));

const { AiModelsProvider } = await import('../ai-models/contexts/aiModelsProvider');
const { useAiModels } = await import('../ai-models/hooks/useAiModels');
const { useOrbitChat } = await import('./hooks/useOrbitChat');
const { default: OrbitThread } = await import('./components/orbit-thread');

const text = (node: ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : text(child))).join('');
const FAILURE = 'Your model "Alpha" did not answer: the provider says the account has no credit or quota left.';
const LIMIT =
  'TOO MANY REQUESTS: You have reached the limit of 10 messages per hour with ORBIT; you can write again in 20 minutes.';
const MESSAGES = '/orbit/conversations/c1/messages';
const event = (data: Record<string, unknown>) => new Response(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);

describe('ORBIT when the model does not answer', () => {
  let view: ReactTestRenderer;
  let api: ReturnType<typeof fakeAiModelsApi>;
  let reply: (call: FakeCall) => Response;
  let status: () => { available: boolean };
  const chat: { current: ReturnType<typeof useOrbitChat> | null } = { current: null };
  const models: { current: ReturnType<typeof useAiModels> | null } = { current: null };
  const stay = () => undefined;

  function Chat() {
    models.current = useAiModels();
    chat.current = useOrbitChat({ conversationId: 'c1', onConversationChange: stay });
    return <OrbitThread chat={chat.current} empty={null} />;
  }

  beforeEach(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    status = () => ({ available: true });
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  async function render(own: typeof ALPHA | null, plans: Record<string, unknown>[] = []) {
    api = fakeAiModelsApi(
      { providers: [ALPHA, BETA], features: features(own ? { orbit: uses(own) } : {}) },
      {
        '/orbit/status': () => Response.json(status()),
        '/orbit/conversations': () => Response.json([]),
        '/orbit/conversations/c1': () => Response.json({ id: 'c1', messages: [], plans }),
        [MESSAGES]: call => reply(call),
      }
    );
    session.fetch = api.fetch;
    await act(async () => {
      view = create(
        <AiModelsProvider>
          <Chat />
        </AiModelsProvider>
      );
    });
  }
  const providerInUse = () => api.state.features[0].assignment?.own && api.state.features[0].assignment.providerId;
  const answers = (content: string) =>
    event({
      type: 'done',
      messages: [
        { id: 'u', role: 'user', content: 'Hi' },
        { id: 'a', role: 'assistant', content },
      ],
      plan: null,
    });
  const send = () => act(async () => void (await chat.current!.send('Hi')));
  const thread = () =>
    view.root.findAll(node => node.type === 'div' && node.props['data-role'] !== undefined).map(node => text(node.findByType('p')));
  // The first paragraph of each message is what it says.
  const said = () =>
    view.root
      .findAll(node => node.type === 'div' && node.props['data-role'] !== undefined)
      .map(node => text(node.findAllByType('p')[0]));
  const buttons = () => view.root.findAllByType('button').map(node => text(node).trim());
  const click = async (label: string) => {
    const found = view.root.find(node => node.type === 'button' && text(node).trim() === label);
    await act(async () => void (await found.props.onClick()));
  };
  const sent = () => api.of('POST', MESSAGES);

  it.each([
    ['before it answers', () => Response.json({ error: FAILURE, code: 'AI_MODEL_FAILED', reason: 'no_credit' }, { status: 424 })],
    ['while it answers', () => event({ type: 'error', error: FAILURE, code: 'AI_MODEL_FAILED', status: 424 })],
  ])('says why it failed (%s) and sends the message again to the model the user picks', async (_when, failure) => {
    await render(ALPHA);
    reply = () => (providerInUse() === 'alpha' ? failure() : answers('From Beta'));
    await send();
    expect(said()).toEqual(['Hi', FAILURE]);
    expect(buttons()).toEqual(['Try again', 'SPHERE’s model', 'Beta · openai/gpt-oss-120b']);
    // Nothing is asked of another model until the user picks it.
    expect(sent()).toHaveLength(1);

    await click('Beta · openai/gpt-oss-120b');
    expect(providerInUse()).toBe('beta');
    expect(sent()).toHaveLength(2);
    expect(thread()).toEqual(['Hi', 'From Beta']);
  });

  it('offers the user’s models past the hourly limit of SPHERE’s', async () => {
    await render(null);
    reply = () => (!providerInUse() ? Response.json({ error: LIMIT }, { status: 429 }) : answers('From Alpha'));
    await send();
    expect(text(view.root)).toContain('Ask one of your models instead:');
    // The same message to SPHERE's model would be refused again.
    expect(buttons()).toEqual(['Alpha · gpt-6-luna', 'Beta · openai/gpt-oss-120b']);
    await click('Alpha · gpt-6-luna');
    expect(thread()).toEqual(['Hi', 'From Alpha']);
  });

  it('offers no other model when something else failed', async () => {
    await render(ALPHA);
    reply = () => Response.json({ error: 'Conversation not found' }, { status: 404 });
    await send();
    expect(buttons()).toEqual(['Try again']);
  });

  it('asks whether ORBIT is available again once the model changes', async () => {
    status = () => ({ available: Boolean(providerInUse()) });
    await render(null);
    expect(chat.current!.availability).toBe('unavailable');
    await act(async () => models.current!.assign({ feature: 'sphere/orbit', providerId: 'alpha', model: 'gpt-6-luna' }));
    expect(chat.current!.availability).toBe('available');
  });

  it('shows the models a plan changed', async () => {
    const plan = { id: 'p1', conversationId: 'c1', summary: '', source: 'chat', status: 'PENDING', steps: [], warnings: [], ignoredRows: [] };
    await render(null, [plan]);
    api.assign('sphere/orbit', uses(BETA));
    reply = () => answers('');
    await act(async () => void (await chat.current!.confirm('p1').catch(() => undefined)));
    expect(models.current!.settings!.features[0].assignment).toEqual(uses(BETA));
  });
});
