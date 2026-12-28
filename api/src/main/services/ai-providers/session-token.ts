import crypto from 'crypto';
import { isReasoning, type Reasoning } from './reasoning';

/**
 * Session tokens for the features that run in another service. The browser gets one from
 * here and hands it to that service, which sends it back as the API key of the gateway. A
 * token names the user, one feature, and the provider, model and reasoning it had when it
 * was issued, so work already started ends with the model it began with; it opens the
 * gateway of that feature and of no other. It is signed and expires, and changing the
 * provider's address or key, or removing it, ends it before. It is not the provider's key,
 * which never leaves the server.
 */

const TOKEN_PREFIX = 'sph_ait_';
const TOKEN_PURPOSE = 'ai-model-session';
const SCOPE_PURPOSE = 'ai-model-session-scope';
const MAX_TOKEN_LENGTH = 1024;

export interface SessionClaims {
  userId: string;
  feature: string;
  providerId: string;
  /** The provider's revision. */
  revision: number;
  model: string;
  reasoning: Reasoning;
}

/** A MAC of `data` for one purpose, with a secret of the server. */
export type Signer = (purpose: string, data: string) => Buffer;

export const isSessionToken = (token: string) => token.startsWith(TOKEN_PREFIX);

export class SessionTokens {
  constructor(private readonly sign: Signer) {}

  issue(claims: SessionClaims, lifetimeSeconds: number, now = Date.now()): { token: string; expiresAt: Date } {
    const expires = Math.floor(now / 1000) + lifetimeSeconds;
    const { userId, feature, providerId, revision, model, reasoning } = claims;
    const payload = Buffer.from(
      JSON.stringify({ u: userId, f: feature, p: providerId, r: revision, m: model, l: reasoning, e: expires })
    ).toString('base64url');
    const signature = this.sign(TOKEN_PURPOSE, payload).toString('base64url');
    return { token: `${TOKEN_PREFIX}${payload}.${signature}`, expiresAt: new Date(expires * 1000) };
  }

  /** What a token names, or null when it is not valid (or expired). */
  verify(token: unknown): (SessionClaims & { expiresAt: Date }) | null {
    if (typeof token !== 'string' || !isSessionToken(token) || token.length > MAX_TOKEN_LENGTH) return null;
    const [payload, signature, extra] = token.slice(TOKEN_PREFIX.length).split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = this.sign(TOKEN_PURPOSE, payload);
    const given = Buffer.from(signature, 'base64url');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if ([data?.u, data?.f, data?.p, data?.m].some(value => typeof value !== 'string') || !isReasoning(data?.l)) return null;
      if (!Number.isInteger(data?.r) || !Number.isFinite(data?.e) || data.e * 1000 <= Date.now()) return null;
      return {
        userId: data.u,
        feature: data.f,
        providerId: data.p,
        revision: data.r,
        model: data.m,
        reasoning: data.l,
        expiresAt: new Date(data.e * 1000),
      };
    } catch {
      return null;
    }
  }

  /**
   * The same for every session of a user with the same model, and different for any other,
   * without saying whose it is: for a service that caches what it made with a session.
   */
  scopeOf({ userId, feature, providerId, revision, model, reasoning }: SessionClaims): string {
    return this.sign(SCOPE_PURPOSE, JSON.stringify([userId, feature, providerId, revision, model, reasoning]))
      .subarray(0, 16)
      .toString('base64url');
  }
}
