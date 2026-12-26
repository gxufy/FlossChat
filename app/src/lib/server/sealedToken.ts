/*
 * What streamers connected FlossChat with (Facebook's and Instagram's access
 * tokens, the key in a Rumble private link) is sealed before it is stored:
 * AES-256-GCM, with a key drawn from the session secret and what the token is
 * for.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const SEALED_PREFIX = 'v1.';

export type SealedTokenKind = 'facebook page' | 'instagram account' | 'instagram viewers' | 'rumble channel';

function sealKey(secret: string, kind: SealedTokenKind): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), `flosschat ${kind} token`, 32));
}

export function sealToken(token: string, secret: string, kind: SealedTokenKind): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(secret, kind), iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return SEALED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** The token, or null when it was sealed with another key or changed. */
export function unsealToken(sealed: string, secret: string, kind: SealedTokenKind): string | null {
  if (!sealed.startsWith(SEALED_PREFIX)) return null;
  try {
    const raw = Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64url');
    if (raw.length < 29) return null;
    const decipher = createDecipheriv('aes-256-gcm', sealKey(secret, kind), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
