import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  assertSafeBaseUrl,
  EndpointError,
  isBlockedAddress,
  normalizeBaseUrl,
  safeRequest,
  setResolverForTests,
  UpstreamError,
} from '../../main/services/ai-providers/safe-endpoint';
import { completionBody, failureOf, newLearnedLimits, providerChat } from '../../main/services/ai-providers/openai-compatible';

/**
 * The checks that keep SPHERE from calling private networks on behalf of a user who
 * types a provider URL (SSRF), and the OpenAI-compatible client that goes through
 * them. Network calls go to a local server allowed through LLM_PROVIDER_ALLOWED_HOSTS,
 * the way an administrator allows a self-hosted model; DNS answers are faked.
 */

const ORIGINAL_ENV = {
  ENVIRONMENT: process.env.ENVIRONMENT,
  LLM_PROVIDER_ALLOWED_HOSTS: process.env.LLM_PROVIDER_ALLOWED_HOSTS,
};

type Handler = (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void;

let server: http.Server;
let port: number;
let handler: Handler;
const hits: Array<{ method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }> = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, body, res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise(resolve => server.close(resolve));
});

afterEach(() => {
  hits.length = 0;
  setResolverForTests();
  for (const [name, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const allowLocalServer = () => {
  process.env.LLM_PROVIDER_ALLOWED_HOSTS = `127.0.0.1:${port}`;
};

const json = (res: http.ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
};

const COMPLETION = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }],
};

const problemOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    if (err instanceof EndpointError) return err.problem;
    throw err;
  }
  return null;
};

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fd00::1',
    'fc00::7',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe',
    '2002:a00:1::1',
    '2001:0:4136:e378:8000:63bf:80ff:fffe',
    'not-an-ip',
  ])('blocks %s', address => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '104.18.32.47', '2606:4700:4700::1111', '2a00:1450:4003:80e::200e'])('allows %s', address => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('normalizeBaseUrl', () => {
  it('keeps a public https URL without its trailing slash', () => {
    expect(normalizeBaseUrl('https://api.openai.com/v1/').href).toBe('https://api.openai.com/v1');
  });

  it.each([
    ['not a url', 'invalid_url'],
    ['ftp://api.example.com/v1', 'invalid_url'],
    ['file:///etc/passwd', 'invalid_url'],
    ['https://api.example.com/v1?key=1', 'invalid_url'],
    ['https://api.example.com/v1#x', 'invalid_url'],
    ['https://user:secret@api.example.com/v1', 'credentials_in_url'],
    ['https://localhost/v1', 'blocked_address'],
    ['https://api.localhost/v1', 'blocked_address'],
    ['https://metadata.google.internal/computeMetadata/v1', 'blocked_address'],
    ['https://printer.local', 'blocked_address'],
    ['https://router.home.arpa', 'blocked_address'],
    ['https://intranet/v1', 'blocked_address'],
    ['https://169.254.169.254/latest/meta-data', 'blocked_address'],
    ['https://10.0.0.8/v1', 'blocked_address'],
    ['https://[::1]/v1', 'blocked_address'],
    ['https://[::ffff:127.0.0.1]/v1', 'blocked_address'],
    ['https://2130706433/v1', 'blocked_address'],
    ['https://0x7f000001/v1', 'blocked_address'],
    ['https://0177.0.0.1/v1', 'blocked_address'],
  ])('refuses %s (%s)', (raw, problem) => {
    let caught: unknown;
    try {
      normalizeBaseUrl(raw);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(EndpointError);
    expect((caught as EndpointError).problem).toBe(problem);
  });

  it('refuses http outside development, and allows it there', () => {
    process.env.ENVIRONMENT = 'production';
    expect(() => normalizeBaseUrl('http://api.example.com/v1')).toThrow(EndpointError);
    process.env.ENVIRONMENT = 'development';
    expect(normalizeBaseUrl('http://api.example.com/v1').protocol).toBe('http:');
    // Development still never reaches private addresses.
    expect(() => normalizeBaseUrl('http://127.0.0.1:11434/v1')).toThrow(EndpointError);
  });

  it('lets an administrator allow a host and port, over http too', () => {
    process.env.ENVIRONMENT = 'production';
    process.env.LLM_PROVIDER_ALLOWED_HOSTS = 'ollama:11434, localhost:8000';
    expect(normalizeBaseUrl('http://ollama:11434/v1').host).toBe('ollama:11434');
    expect(normalizeBaseUrl('http://localhost:8000/v1').host).toBe('localhost:8000');
    expect(() => normalizeBaseUrl('http://ollama:11435/v1')).toThrow(EndpointError);
    expect(() => normalizeBaseUrl('http://localhost:8001/v1')).toThrow(EndpointError);
  });
});

describe('assertSafeBaseUrl (DNS)', () => {
  it('accepts a host whose every address is public', async () => {
    setResolverForTests(async () => ['104.18.32.47', '2606:4700::6812:202f']);
    expect((await assertSafeBaseUrl('https://api.example.com/v1')).href).toBe('https://api.example.com/v1');
  });

  it('refuses a host that resolves to a private address', async () => {
    setResolverForTests(async () => ['10.0.0.5']);
    expect(await problemOf(assertSafeBaseUrl('https://evil.example.com/v1'))).toBe('blocked_address');
  });

  it('refuses a host when any of its addresses is private', async () => {
    setResolverForTests(async () => ['104.18.32.47', '169.254.169.254']);
    expect(await problemOf(assertSafeBaseUrl('https://evil.example.com/v1'))).toBe('blocked_address');
  });

  it('refuses a host that resolves to an IPv6 address carrying a private IPv4', async () => {
    setResolverForTests(async () => ['::ffff:127.0.0.1']);
    expect(await problemOf(assertSafeBaseUrl('https://evil.example.com/v1'))).toBe('blocked_address');
  });

  it('reports a host that does not resolve', async () => {
    setResolverForTests(async () => {
      throw new Error('ENOTFOUND');
    });
    expect(await problemOf(assertSafeBaseUrl('https://nowhere.example.com/v1'))).toBe('unresolvable_host');
    setResolverForTests(async () => []);
    expect(await problemOf(assertSafeBaseUrl('https://nowhere.example.com/v1'))).toBe('unresolvable_host');
  });
});

describe('safeRequest', () => {
  it('checks DNS again on every call, so a host that turns private later is never reached', async () => {
    process.env.ENVIRONMENT = 'development';
    let answer = '104.18.32.47';
    setResolverForTests(async () => [answer]);
    const url = await assertSafeBaseUrl(`http://rebind.example.com:${port}/v1`);

    // DNS rebinding: the name now points at the server SPHERE runs on.
    answer = '127.0.0.1';
    handler = (_req, _body, res) => json(res, 200, COMPLETION);
    const target = new URL(url.href + '/chat/completions');
    await expect(
      safeRequest(target, { method: 'POST', headers: {}, body: '{}', timeoutMs: 2000, maxResponseBytes: 1024 })
    ).rejects.toMatchObject({ problem: 'blocked_address' });
    expect(hits).toHaveLength(0);
  });

  it('never follows a redirect', async () => {
    allowLocalServer();
    handler = (req, _body, res) => {
      if (req.url === '/v1/chat/completions') {
        res.writeHead(307, { location: 'http://169.254.169.254/latest/meta-data' });
        res.end();
      } else json(res, 200, COMPLETION);
    };
    const target = new URL(`http://127.0.0.1:${port}/v1/chat/completions`);
    await expect(
      safeRequest(target, { method: 'POST', headers: {}, body: '{}', timeoutMs: 2000, maxResponseBytes: 1024 })
    ).rejects.toMatchObject({ kind: 'redirect' });
    expect(hits.map(hit => hit.url)).toEqual(['/v1/chat/completions']);
  });

  it('cuts answers larger than the limit, declared or not', async () => {
    allowLocalServer();
    const target = new URL(`http://127.0.0.1:${port}/big`);
    const options = { method: 'POST' as const, headers: {}, body: '{}', timeoutMs: 2000, maxResponseBytes: 1024 };

    handler = (_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '5000' });
      res.end('x'.repeat(5000));
    };
    await expect(safeRequest(target, options)).rejects.toMatchObject({ kind: 'too_large' });

    handler = (_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      for (let i = 0; i < 10; i++) res.write('y'.repeat(500));
      res.end();
    };
    await expect(safeRequest(target, options)).rejects.toMatchObject({ kind: 'too_large' });
  });

  it('gives up on a provider that does not answer in time', async () => {
    allowLocalServer();
    handler = () => undefined; // never answers
    const target = new URL(`http://127.0.0.1:${port}/slow`);
    const error = await safeRequest(target, {
      method: 'POST',
      headers: {},
      body: '{}',
      timeoutMs: 300,
      maxResponseBytes: 1024,
    }).catch(err => err);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error.kind).toBe('timeout');
  });
});

describe('providerChat', () => {
  const endpoint = () => ({ baseUrl: `http://127.0.0.1:${port}/v1`, model: 'user-model', apiKey: 'sk-user-key', reasoning: 'default' as const });

  it('sends known fields with the user model and key, and returns the completion', async () => {
    allowLocalServer();
    handler = (_req, _body, res) => json(res, 200, COMPLETION);
    const result = await providerChat(endpoint(), {
      model: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'Hi' }],
      reasoning_effort: 'high',
      stream: true,
      user: 'someone',
      extra_headers: { 'x-leak': '1' },
    });

    expect(result).toEqual({ ok: true, payload: COMPLETION });
    expect(hits).toHaveLength(1);
    expect(hits[0].url).toBe('/v1/chat/completions');
    expect(hits[0].headers.authorization).toBe('Bearer sk-user-key');
    expect(JSON.parse(hits[0].body)).toEqual({
      messages: [{ role: 'user', content: 'Hi' }],
      reasoning_effort: 'high',
      model: 'user-model',
      stream: false,
    });
  });

  it('sends no Authorization header without a key', async () => {
    allowLocalServer();
    handler = (_req, _body, res) => json(res, 200, COMPLETION);
    await providerChat({ ...endpoint(), apiKey: null }, { messages: [{ role: 'user', content: 'Hi' }] });
    expect(hits[0].headers.authorization).toBeUndefined();
  });

  it('drops an optional field the provider refuses, and remembers it', async () => {
    allowLocalServer();
    handler = (_req, body, res) => {
      if ('reasoning_effort' in JSON.parse(body)) {
        json(res, 400, { error: { message: '`reasoning_effort` is not supported with this model', param: 'reasoning_effort' } });
      } else json(res, 200, COMPLETION);
    };
    const learned = newLearnedLimits();
    const input = { messages: [{ role: 'user', content: 'Hi' }], reasoning_effort: 'high' };

    expect((await providerChat(endpoint(), input, { learned })).ok).toBe(true);
    expect(hits).toHaveLength(2);
    expect(learned.refusedFields).toContain('reasoning_effort');

    hits.length = 0;
    expect((await providerChat(endpoint(), input, { learned })).ok).toBe(true);
    expect(hits).toHaveLength(1);
  });

  it.each([
    [401, { error: { message: 'Invalid API key' } }, 'unauthorized'],
    [403, { error: { message: 'Forbidden' } }, 'unauthorized'],
    [404, { error: { message: 'The model `x` does not exist' } }, 'model_not_found'],
    [400, { error: { message: 'model not found', code: 'model_not_found' } }, 'model_not_found'],
    [429, { error: { message: 'Rate limit reached' } }, 'rate_limited'],
    [500, { error: { message: 'boom' } }, 'provider_error'],
    [400, { error: { message: 'messages: field required' } }, 'bad_request'],
  ])('reports a %i answer as %s', async (status, payload, reason) => {
    allowLocalServer();
    handler = (_req, _body, res) => json(res, status, payload);
    const result = await providerChat(endpoint(), { messages: [{ role: 'user', content: 'Hi' }] });
    expect(result).toMatchObject({ ok: false, reason });
    expect(hits).toHaveLength(1);
  });

  it('reports answers that are not a completion', async () => {
    allowLocalServer();
    handler = (_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>login</html>');
    };
    expect(await providerChat(endpoint(), { messages: [] })).toMatchObject({ ok: false, reason: 'invalid_response' });
    handler = (_req, _body, res) => json(res, 200, { choices: [] });
    expect(await providerChat(endpoint(), { messages: [] })).toMatchObject({ ok: false, reason: 'invalid_response' });
  });

  it('reports a redirect as an invalid answer and a private address as blocked', async () => {
    allowLocalServer();
    handler = (_req, _body, res) => {
      res.writeHead(302, { location: 'http://10.0.0.1/' });
      res.end();
    };
    expect(await providerChat(endpoint(), { messages: [] })).toMatchObject({ ok: false, reason: 'invalid_response' });

    delete process.env.LLM_PROVIDER_ALLOWED_HOSTS;
    hits.length = 0;
    expect(await providerChat(endpoint(), { messages: [] })).toMatchObject({ ok: false, reason: 'blocked_address' });
    expect(hits).toHaveLength(0);
  });

  it('reports a provider that cannot be reached', async () => {
    const closed = http.createServer();
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise(resolve => closed.close(resolve));
    process.env.LLM_PROVIDER_ALLOWED_HOSTS = `127.0.0.1:${closedPort}`;

    const result = await providerChat({ baseUrl: `http://127.0.0.1:${closedPort}/v1`, model: 'm', apiKey: null, reasoning: 'default' }, { messages: [] });
    expect(result).toMatchObject({ ok: false, reason: 'unreachable' });
  });
});

describe('failureOf', () => {
  // How each provider says it, in the words of its documentation or of its API.
  it.each([
    ['OpenAI, credits gone', 429, { error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }, 'no_credit'],
    ['OpenAI, a spend limit', 429, { error: { message: 'Limit reached', code: 'project_spend_limit_exceeded' } }, 'no_credit'],
    ['OpenAI, a passing limit', 429, { error: { message: 'Rate limit reached for requests', code: 'rate_limit_exceeded' } }, 'rate_limited'],
    ['Anthropic, billing', 402, { type: 'error', error: { type: 'billing_error', message: 'Check your payment details' } }, 'no_credit'],
    ['Anthropic, low balance', 400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the API' } }, 'no_credit'],
    ['Anthropic, spend cap', 429, { error: { type: 'rate_limit_error', message: 'Limit', details: { error_code: 'enforced_spend_limit_reached' } } }, 'no_credit'],
    ['Anthropic, overloaded', 529, { error: { type: 'overloaded_error', message: 'Overloaded' } }, 'provider_error'],
    ['Gemini, prepaid credit gone', 402, [{ error: { code: 'payment_required', message: 'Prepay credit balance is depleted' } }], 'no_credit'],
    ['Gemini, daily quota', 429, [{ error: { code: 'quota_exceeded', message: 'Quota exceeded' } }], 'no_credit'],
    ['Gemini, bad key', 400, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }], 'unauthorized'],
    ['OpenRouter, credits', 402, { error: { code: 402, message: 'Insufficient credits' } }, 'no_credit'],
    ['OpenRouter, no tools', 404, { error: { code: 404, message: 'No endpoints found that support tool use' } }, 'tools_unsupported'],
    ['DeepSeek, balance', 402, { error: { message: 'Insufficient Balance' } }, 'no_credit'],
    ['Ollama, no tools', 400, { error: { message: '"gemma:2b" does not support tools' } }, 'tools_unsupported'],
    ['a long conversation', 400, { error: { message: "This model's maximum context length is 8192 tokens", code: 'context_length_exceeded' } }, 'too_long'],
    ['no body at all', 403, undefined, 'unauthorized'],
  ])('%s', (_name, status, payload, reason) => {
    expect(failureOf(status, payload, { withTools: true })).toBe(reason);
  });

  it('takes a short wait as a passing limit, whatever its words', () => {
    const payload = { error: { message: 'You exceeded your current quota, check your plan' } };
    expect(failureOf(429, payload)).toBe('no_credit');
    expect(failureOf(429, payload, { retryInSeconds: 12 })).toBe('rate_limited');
  });
});

describe('completionBody', () => {
  it('forces the user model and turns streaming off', () => {
    expect(completionBody({ model: 'other', stream: true, messages: [], temperature: 0.2, metadata: { a: 1 } }, 'mine')).toEqual({
      messages: [],
      temperature: 0.2,
      model: 'mine',
      stream: false,
    });
  });
});
