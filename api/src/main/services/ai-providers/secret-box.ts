import crypto from 'crypto';

/**
 * Encrypts the API keys users give for their own model providers, so a copy of
 * the database alone does not reveal them. AES-256-GCM with a key derived from
 * LLM_PROVIDER_ENCRYPTION_KEY, which never leaves the server; without it, users cannot
 * configure a provider (the feature reports itself unavailable).
 */
export interface SealedSecret {
  /** Format of the fields below, so the scheme can change without losing old keys. */
  v: 1;
  iv: string;
  ciphertext: string;
  tag: string;
}

const MIN_SECRET_LENGTH = 32;

function encryptionKey(): Buffer | null {
  const secret = process.env.LLM_PROVIDER_ENCRYPTION_KEY ?? '';
  if (secret.length < MIN_SECRET_LENGTH) return null;
  // HKDF turns any long enough secret (hex, base64 or a passphrase) into a 256-bit key.
  return Buffer.from(crypto.hkdfSync('sha256', secret, 'sphere', 'llm-provider-api-key', 32));
}

/** Whether the server can store provider keys: LLM_PROVIDER_ENCRYPTION_KEY has at least 32 characters. */
export function secretBoxAvailable(): boolean {
  return encryptionKey() !== null;
}

export class SecretBoxUnavailableError extends Error {
  constructor() {
    super('LLM_PROVIDER_ENCRYPTION_KEY is not set (at least 32 characters)');
  }
}

/** The text sealed with the server's key. `context` (e.g. the user id) must be given again to open it. */
export function sealSecret(plaintext: string, context: string): SealedSecret {
  const key = encryptionKey();
  if (!key) throw new SecretBoxUnavailableError();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

/**
 * The text a sealed secret holds, or null when it cannot be opened: the server's key
 * changed, the context is not the one it was sealed with, or it was tampered with.
 */
export function openSecret(sealed: SealedSecret | null | undefined, context: string): string | null {
  const key = encryptionKey();
  if (!key || !sealed || sealed.v !== 1) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(sealed.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}
