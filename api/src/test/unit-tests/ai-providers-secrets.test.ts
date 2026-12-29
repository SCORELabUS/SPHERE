import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSecret, sealSecret, secretBoxAvailable, SecretBoxUnavailableError } from '../../main/services/ai-providers/secret-box';
import { SessionTokens, isSessionToken, type SessionClaims } from '../../main/services/ai-providers/session-token';
import { serverHmac } from '../../main/utils/users/helpers';

/** How users' provider keys are stored, and the session tokens other services carry back to SPHERE. */

const ORIGINAL_KEY = process.env.LLM_PROVIDER_ENCRYPTION_KEY;
const KEY = 'a-test-encryption-key-of-at-least-32-characters';

beforeEach(() => {
  process.env.LLM_PROVIDER_ENCRYPTION_KEY = KEY;
});

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.LLM_PROVIDER_ENCRYPTION_KEY;
  else process.env.LLM_PROVIDER_ENCRYPTION_KEY = ORIGINAL_KEY;
});

describe('secret box', () => {
  it('needs an encryption key of at least 32 characters', () => {
    delete process.env.LLM_PROVIDER_ENCRYPTION_KEY;
    expect(secretBoxAvailable()).toBe(false);
    expect(() => sealSecret('sk-1', 'harvey:u1')).toThrow(SecretBoxUnavailableError);
    process.env.LLM_PROVIDER_ENCRYPTION_KEY = 'too-short';
    expect(secretBoxAvailable()).toBe(false);
    process.env.LLM_PROVIDER_ENCRYPTION_KEY = KEY;
    expect(secretBoxAvailable()).toBe(true);
  });

  it('stores no plaintext and opens what it sealed', () => {
    const sealed = sealSecret('sk-very-secret-key', 'harvey:u1');
    expect(JSON.stringify(sealed)).not.toContain('sk-very-secret-key');
    expect(openSecret(sealed, 'harvey:u1')).toBe('sk-very-secret-key');
  });

  it('uses a fresh IV each time', () => {
    expect(sealSecret('sk-1', 'harvey:u1').iv).not.toBe(sealSecret('sk-1', 'harvey:u1').iv);
  });

  it('binds a key to its user: copied to another user it does not open', () => {
    const sealed = sealSecret('sk-1', 'harvey:u1');
    expect(openSecret(sealed, 'harvey:u2')).toBeNull();
  });

  it('does not open a tampered secret, or one sealed with another key', () => {
    const sealed = sealSecret('sk-1', 'harvey:u1');
    const ciphertext = Buffer.from(sealed.ciphertext, 'base64');
    ciphertext[0] ^= 1;
    expect(openSecret({ ...sealed, ciphertext: ciphertext.toString('base64') }, 'harvey:u1')).toBeNull();

    process.env.LLM_PROVIDER_ENCRYPTION_KEY = 'another-encryption-key-of-32-characters-or-more';
    expect(openSecret(sealed, 'harvey:u1')).toBeNull();
    delete process.env.LLM_PROVIDER_ENCRYPTION_KEY;
    expect(openSecret(sealed, 'harvey:u1')).toBeNull();
  });
});

describe('session tokens', () => {
  const tokens = new SessionTokens(serverHmac);
  const CLAIMS: SessionClaims = { userId: 'user-1', feature: 'sphere/a-mint', providerId: 'provider-1', revision: 3, model: 'openai/gpt', reasoning: 'high' };

  it('name the user, the feature and the model it had, for as long as they are told to', () => {
    const { token, expiresAt } = tokens.issue(CLAIMS, 90 * 60);
    expect(isSessionToken(token)).toBe(true);
    expect(tokens.verify(token)).toEqual({ ...CLAIMS, expiresAt: new Date(Math.floor(expiresAt.getTime() / 1000) * 1000) });
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(90 * 60_000);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(89 * 60_000);
  });

  it('expire', () => {
    expect(tokens.verify(tokens.issue(CLAIMS, 60, Date.now() - 61_000).token)).toBeNull();
  });

  it('fit in a header even with the longest model', () => {
    const claims = { ...CLAIMS, userId: 'a'.repeat(24), providerId: 'b'.repeat(24), model: 'm'.repeat(200) };
    expect(tokens.verify(tokens.issue(claims, 60).token)?.model).toBe(claims.model);
  });

  it('cannot be forged or changed', () => {
    const { token } = tokens.issue(CLAIMS, 600);
    const [payload, signature] = token.slice('sph_ait_'.length).split('.');
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const forged = Buffer.from(JSON.stringify({ ...data, f: 'sphere/harvey' })).toString('base64url');
    for (const wrong of [
      `sph_ait_${forged}.${signature}`,
      `sph_ait_${payload}.${signature.slice(0, -2)}AA`,
      `sph_ait_${payload}.${signature}.extra`,
      `sph_ait_${payload}`,
      `sph_oat_${payload}.${signature}`,
      `sph_ait_${'a'.repeat(1100)}.${signature}`,
      new SessionTokens(() => Buffer.alloc(32)).issue(CLAIMS, 600).token,
      undefined,
      42,
    ]) {
      expect(tokens.verify(wrong)).toBeNull();
    }
  });

  it('give services a scope that tells models apart and says nothing of the user', () => {
    const scope = tokens.scopeOf(CLAIMS);
    expect(tokens.scopeOf({ ...CLAIMS })).toBe(scope);
    expect(scope).not.toContain('user-1');
    for (const change of [{ userId: 'user-2' }, { model: 'other' }, { reasoning: 'low' as const }, { revision: 4 }]) {
      expect(tokens.scopeOf({ ...CLAIMS, ...change })).not.toBe(scope);
    }
  });
});
