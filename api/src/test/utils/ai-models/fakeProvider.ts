import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ProviderHit {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  authorization?: string;
  body: any;
}

export type ProviderReply =
  | { status: number; payload: unknown; headers?: Record<string, string> }
  /** Server-sent chunks, as a provider streams them. */
  | { chunks: unknown[] };

export const completion = (message: Record<string, unknown>, finishReason = 'stop') => ({
  status: 200,
  payload: {
    id: 'chatcmpl-user',
    object: 'chat.completion',
    created: 0,
    model: 'user-model',
    choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', ...message } }],
  },
});

export const says = (content: string) => completion({ content });

export const callsTool = (name: string, args: Record<string, unknown> = {}, id = 'call_1', extra: Record<string, unknown> = {}) =>
  completion(
    { content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) }, ...extra }] },
    'tool_calls'
  );

export const refuses = (status: number, error: Record<string, unknown>, headers?: Record<string, string>) => ({
  status,
  payload: { error },
  headers,
});

/**
 * An OpenAI-compatible provider on this machine, which records what it is sent and
 * answers with `reply`. LLM_PROVIDER_ALLOWED_HOSTS has to allow its host for SPHERE to
 * call it, as an administrator would for a self-hosted model.
 */
export class FakeProvider {
  readonly hits: ProviderHit[] = [];
  reply: (body: any, hit: ProviderHit) => ProviderReply = () => says('From your model');
  private server!: http.Server;
  port = 0;

  async start(): Promise<this> {
    this.server = http.createServer((req, res) => {
      let text = '';
      req.on('data', chunk => (text += chunk));
      req.on('end', () => {
        const hit: ProviderHit = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          authorization: req.headers.authorization,
          body: text ? JSON.parse(text) : undefined,
        };
        this.hits.push(hit);
        const reply = this.reply(hit.body, hit);
        if ('chunks' in reply) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          for (const chunk of reply.chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          res.end('data: [DONE]\n\n');
          return;
        }
        res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
        res.end(JSON.stringify(reply.payload));
      });
    });
    await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  get host() {
    return `127.0.0.1:${this.port}`;
  }

  get url() {
    return `http://${this.host}/v1`;
  }

  /** The chat completions it was asked for. */
  get chats() {
    return this.hits.filter(hit => hit.url === '/v1/chat/completions');
  }

  reset() {
    this.hits.length = 0;
    this.reply = () => says('From your model');
  }

  async stop() {
    this.server.closeAllConnections?.();
    await new Promise(resolve => this.server.close(resolve));
  }
}
