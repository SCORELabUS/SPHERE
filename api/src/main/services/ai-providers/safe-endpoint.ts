import dns from 'dns';
import net from 'net';
import { Agent, ProxyAgent, request, type Dispatcher } from 'undici';

/**
 * SPHERE calls model providers at addresses users type, so every such call goes
 * through here and never reaches SPHERE's own network: the loopback, private and
 * link-local ranges (cloud metadata included), and the other reserved ones.
 *
 * - The host is resolved and every address it has is checked; the connection then
 *   goes to the address that was checked (the Host header and TLS name stay the
 *   host's), so a second DNS answer cannot point it somewhere else.
 * - Redirects are refused, there are timeouts, and answers have a size cap.
 * - https is required, except in development.
 * - LLM_PROVIDER_ALLOWED_HOSTS lists hosts (`host` or `host:port`) that skip these
 *   checks, for a self-hosted model on the local network such as Ollama; they may use
 *   http and are reached directly, never through the outbound proxy.
 */

export type EndpointProblem =
  | 'invalid_url'
  | 'insecure_scheme'
  | 'credentials_in_url'
  | 'blocked_address'
  | 'unresolvable_host';

export class EndpointError extends Error {
  constructor(public readonly problem: EndpointProblem, message: string) {
    super(message);
  }
}

const ENDPOINT_MESSAGES: Record<EndpointProblem, string> = {
  invalid_url: 'Enter the base URL of an OpenAI-compatible API, such as https://api.openai.com/v1.',
  insecure_scheme: 'The base URL must use https.',
  credentials_in_url: 'Do not put credentials in the URL: use the API key field.',
  blocked_address:
    'This address is on a private or reserved network, which SPHERE does not call. A self-hosted model needs the server administrator to allow it.',
  unresolvable_host: 'The host of this URL cannot be found.',
};

export const endpointMessage = (problem: EndpointProblem) => ENDPOINT_MESSAGES[problem];

const MAX_URL_LENGTH = 2048;

// Ranges SPHERE never calls on behalf of a user. Addresses that embed an IPv4 one
// (mapped, NAT64, 6to4, Teredo) are checked again through the address they embed.
const BLOCKED_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const;

const BLOCKED_V6 = [
  ['::', 128],
  ['::1', 128],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const;

const blockList = new net.BlockList();
for (const [address, prefix] of BLOCKED_V4) blockList.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of BLOCKED_V6) blockList.addSubnet(address, prefix, 'ipv6');

/** The 16 bytes of an IPv6 address, or null when it is not one. */
function ipv6Bytes(address: string): number[] | null {
  if (net.isIPv6(address) === false) return null;
  let text = address.toLowerCase().split('%')[0];
  // A trailing dotted IPv4 (::ffff:1.2.3.4) becomes two groups.
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = dotted[1].split('.').map(Number);
    text = text.slice(0, -dotted[1].length) +
      ((parts[0] << 8) | parts[1]).toString(16) + ':' + ((parts[2] << 8) | parts[3]).toString(16);
  }
  const [head, tail] = text.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array(text.includes('::') ? missing : 0).fill('0'), ...tailGroups];
  if (groups.length !== 8) return null;
  return groups.flatMap(group => {
    const value = parseInt(group, 16);
    return [(value >> 8) & 0xff, value & 0xff];
  });
}

/** The IPv4 address an IPv6 one carries inside (mapped, NAT64, 6to4 or Teredo), if any. */
function embeddedIpv4(bytes: number[]): string | null {
  const v4 = (offset: number, xor = 0) =>
    bytes.slice(offset, offset + 4).map(byte => (byte ^ xor) & 0xff).join('.');
  const zeros = (from: number, to: number) => bytes.slice(from, to).every(byte => byte === 0);
  // ::ffff:a.b.c.d and the older ::a.b.c.d
  if (zeros(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) return v4(12);
  if (zeros(0, 12)) return v4(12);
  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return v4(12);
  // 2002::/16 (6to4)
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return v4(2);
  // 2001:0000::/32 (Teredo): the client's address, inverted
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return v4(12, 0xff);
  return null;
}

/** Whether SPHERE refuses to call this IP address on behalf of a user. */
export function isBlockedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return blockList.check(address, 'ipv4');
  if (family !== 6) return true;
  const bytes = ipv6Bytes(address);
  if (!bytes) return true;
  const inner = embeddedIpv4(bytes);
  if (inner && blockList.check(inner, 'ipv4')) return true;
  return blockList.check(address.split('%')[0], 'ipv6');
}

interface AllowedHost {
  host: string;
  port: string | null;
}

function allowedHosts(): AllowedHost[] {
  return (process.env.LLM_PROVIDER_ALLOWED_HOSTS ?? '')
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean)
    .map(entry => {
      const bracketed = entry.match(/^\[([^\]]+)\](?::(\d+))?$/);
      if (bracketed) return { host: bracketed[1], port: bracketed[2] ?? null };
      const parts = entry.split(':');
      return parts.length === 2 && /^\d+$/.test(parts[1])
        ? { host: parts[0], port: parts[1] }
        : { host: entry, port: null };
    });
}

const bareHost = (hostname: string) => hostname.replace(/^\[|\]$/g, '').toLowerCase();
const portOf = (url: URL) => url.port || (url.protocol === 'https:' ? '443' : '80');

/** Whether the administrator allowed this endpoint in LLM_PROVIDER_ALLOWED_HOSTS. */
export function isAllowlisted(url: URL): boolean {
  const host = bareHost(url.hostname);
  return allowedHosts().some(entry => entry.host === host && (entry.port === null || entry.port === portOf(url)));
}

function insecureHttpAllowed(): boolean {
  return ['development', 'local', 'testing', 'test'].includes((process.env.ENVIRONMENT ?? '').toLowerCase());
}

// Names that only ever lead inside: refused before any lookup.
const INTERNAL_NAMES = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;

/**
 * The base URL as SPHERE stores it (no trailing slash), checked without DNS:
 * scheme, credentials, and literal addresses or internal names.
 */
export function normalizeBaseUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_URL_LENGTH) {
    throw new EndpointError('invalid_url', endpointMessage('invalid_url'));
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new EndpointError('invalid_url', endpointMessage('invalid_url'));
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new EndpointError('invalid_url', endpointMessage('invalid_url'));
  }
  if (url.username || url.password) {
    throw new EndpointError('credentials_in_url', endpointMessage('credentials_in_url'));
  }
  if (url.search || url.hash) {
    throw new EndpointError('invalid_url', endpointMessage('invalid_url'));
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  const allowlisted = isAllowlisted(url);
  if (url.protocol === 'http:' && !allowlisted && !insecureHttpAllowed()) {
    throw new EndpointError('insecure_scheme', endpointMessage('insecure_scheme'));
  }
  if (!allowlisted) {
    const host = bareHost(url.hostname);
    if (net.isIP(host) ? isBlockedAddress(host) : INTERNAL_NAMES.test(host) || !host.includes('.')) {
      throw new EndpointError('blocked_address', endpointMessage('blocked_address'));
    }
  }
  return url;
}

export const baseUrlText = (url: URL) => url.href.replace(/\/+$/, '');

export type Resolver = (hostname: string) => Promise<string[]>;

const systemResolver: Resolver = async hostname =>
  (await dns.promises.lookup(hostname, { all: true, verbatim: true })).map(entry => entry.address);

let resolver: Resolver = systemResolver;

/** Tests replace DNS with their own answers; called with nothing, it restores the system's. */
export function setResolverForTests(replacement?: Resolver) {
  resolver = replacement ?? systemResolver;
}

/**
 * The address to connect to for this URL, after checking every address its host
 * resolves to. Null for an allowlisted host, which is reached by name.
 */
export async function resolveSafeAddress(url: URL): Promise<string | null> {
  if (isAllowlisted(url)) return null;
  const host = bareHost(url.hostname);
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) throw new EndpointError('blocked_address', endpointMessage('blocked_address'));
    return host;
  }
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new EndpointError('unresolvable_host', endpointMessage('unresolvable_host'));
  }
  if (addresses.length === 0) {
    throw new EndpointError('unresolvable_host', endpointMessage('unresolvable_host'));
  }
  // One bad address is enough: a later lookup could hand that one out.
  if (addresses.some(isBlockedAddress)) {
    throw new EndpointError('blocked_address', endpointMessage('blocked_address'));
  }
  return addresses[0];
}

/** Checks a base URL the way a call would: syntax, then DNS. */
export async function assertSafeBaseUrl(raw: unknown): Promise<URL> {
  const url = normalizeBaseUrl(raw);
  await resolveSafeAddress(url);
  return url;
}

// --- Outbound proxy -----------------------------------------------------------

function proxyFor(url: URL): string | null {
  const names = url.protocol === 'https:'
    ? ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY']
    : ['http_proxy', 'HTTP_PROXY'];
  const proxy = names.map(name => process.env[name]).find(Boolean);
  if (!proxy) return null;
  const host = bareHost(url.hostname);
  const port = portOf(url);
  const bypass = (process.env.no_proxy ?? process.env.NO_PROXY ?? '')
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean)
    .some(entry => {
      if (entry === '*') return true;
      const [name, entryPort] = entry.split(':');
      if (entryPort && entryPort !== port) return false;
      const suffix = name.replace(/^\*?\./, '');
      return host === suffix || host.endsWith('.' + suffix);
    });
  return bypass ? null : proxy;
}

// --- Requests -----------------------------------------------------------------

export class UpstreamError extends Error {
  constructor(
    public readonly kind: 'timeout' | 'unreachable' | 'redirect' | 'too_large' | 'blocked',
    message: string
  ) {
    super(message);
  }
}

interface SafeCall {
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  connectTimeoutMs?: number;
  maxResponseBytes: number;
}

export interface SafeRequestOptions extends SafeCall {
  /** The whole call, from connecting to the last byte. */
  timeoutMs: number;
}

export interface SafeFetchOptions extends SafeCall {
  /** Ends the call, reading the answer included. */
  signal: AbortSignal;
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/**
 * Drops an answer that will not be read. Destroying undici's body emits an abort
 * error, which would end the process without a listener.
 */
function discard(body: Dispatcher.ResponseData['body']) {
  body.on('error', () => undefined);
  body.destroy();
}

const tooLarge = () => new UpstreamError('too_large', 'The provider answer is too large.');

function upstreamErrorOf(err: any, signal: AbortSignal): UpstreamError | EndpointError {
  if (err instanceof UpstreamError || err instanceof EndpointError) return err;
  if (signal.aborted || /timeout/i.test(String(err?.code ?? err?.name ?? ''))) {
    return new UpstreamError('timeout', 'The provider took too long to answer.');
  }
  return new UpstreamError('unreachable', 'The provider could not be reached.');
}

/**
 * Opens a call to a URL under the base URL a user gave, with every protection above:
 * the address is resolved and checked first, the connection is pinned to it, no
 * redirect is followed and an answer that declares too large a size is refused.
 */
async function open(target: URL, options: SafeCall, signal: AbortSignal): Promise<Dispatcher.ResponseData> {
  const pinned = await resolveSafeAddress(target);
  const requestUrl = new URL(target.href);
  if (pinned) requestUrl.hostname = net.isIPv6(pinned) ? `[${pinned}]` : pinned;
  const servername = net.isIP(bareHost(target.hostname)) ? undefined : bareHost(target.hostname);
  const connectTimeout = options.connectTimeoutMs ?? 10_000;

  const proxy = pinned ? proxyFor(target) : null;
  const dispatcher: Dispatcher = proxy
    ? new ProxyAgent({ uri: proxy, requestTls: { servername, timeout: connectTimeout } })
    : new Agent({ connect: { servername, timeout: connectTimeout } });

  try {
    const response = await request(requestUrl, {
      dispatcher,
      method: options.method,
      headers: { ...options.headers, host: target.host },
      body: options.body,
      signal,
      // The signal ends the call: undici's own limits would cut a slow answer first.
      headersTimeout: 0,
      bodyTimeout: 0,
      maxRedirections: 0,
    });
    if (response.statusCode >= 300 && response.statusCode < 400) {
      discard(response.body);
      throw new UpstreamError('redirect', 'The provider answered with a redirect, which SPHERE does not follow.');
    }
    const declared = Number(response.headers['content-length']);
    if (Number.isFinite(declared) && declared > options.maxResponseBytes) {
      discard(response.body);
      throw tooLarge();
    }
    return response;
  } catch (err) {
    throw upstreamErrorOf(err, signal);
  } finally {
    // Closes once the answer has been read (or dropped).
    void dispatcher.close().catch(() => undefined);
  }
}

/** A safe call answered whole, cut at `maxResponseBytes` and at `timeoutMs`. */
export async function safeRequest(target: URL, options: SafeRequestOptions): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  const response = await open(target, options, signal);
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > options.maxResponseBytes) {
        discard(response.body);
        throw tooLarge();
      }
      chunks.push(chunk);
    }
    return { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) };
  } catch (err) {
    throw upstreamErrorOf(err, signal);
  }
}

const NO_BODY_STATUSES = [204, 205, 304];

/**
 * A safe call as `fetch` answers it, so its answer can be read while it arrives. The
 * body fails past `maxResponseBytes`, and when the signal ends the call.
 */
export async function safeFetch(target: URL, options: SafeFetchOptions): Promise<Response> {
  const { signal } = options;
  const response = await open(target, options, signal);
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) headers.append(name, item);
  }
  if (NO_BODY_STATUSES.includes(response.statusCode)) {
    discard(response.body);
    return new Response(null, { status: response.statusCode, headers });
  }

  const chunks = response.body[Symbol.asyncIterator]();
  let size = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await chunks.next();
        if (done) return controller.close();
        size += value.length;
        if (size > options.maxResponseBytes) {
          discard(response.body);
          throw tooLarge();
        }
        controller.enqueue(new Uint8Array(value));
      } catch (err) {
        controller.error(upstreamErrorOf(err, signal));
      }
    },
    cancel() {
      discard(response.body);
    },
  });
  return new Response(body, { status: response.statusCode, headers });
}
