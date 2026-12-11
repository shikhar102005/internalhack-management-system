import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';

const ALGORITHM = 'aes-256-gcm';
const SALT = 'vitsy-vtop-aes-256-gcm-v1';
let cachedKey: { secret: string; key: Buffer } | undefined;

export function assertVtopEncryptionReady(): void {
  if (env.NODE_ENV === 'production' && !env.VTOP_CREDENTIALS_SECRET && env.SUPABASE_JWT_SECRET.length < 8) {
    throw Errors.serviceUnavailable('VTOP connection is temporarily unavailable. Please try again after the server configuration is updated.');
  }
}

function deriveKey(secretOverride?: string): Buffer {
  const configured =
    secretOverride ??
    env.VTOP_CREDENTIALS_SECRET ??
    (env.SUPABASE_JWT_SECRET.length >= 8 ? env.SUPABASE_JWT_SECRET : undefined);

  if (!configured) assertVtopEncryptionReady();

  const secret = configured ?? 'vitsy-local-dev-vtop-key';
  if (secretOverride !== undefined) return scryptSync(secret, SALT, 32);
  if (cachedKey?.secret !== secret) cachedKey = { secret, key: scryptSync(secret, SALT, 32) };
  return cachedKey.key;
}

/**
 * Encrypts a UTF-8 string (such as VTOP password or cookie jar JSON) using AES-256-GCM.
 */
export function encryptVtopSecret(plaintext: string, secretOverride?: string): string {
  const key = deriveKey(secretOverride);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts an AES-256-GCM payload produced by `encryptVtopSecret`.
 */
export function decryptVtopSecret(payload: string, secretOverride?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted VTOP secret format');
  }
  const [ivB64, tagB64, dataB64] = parts as [string, string, string];
  function decode(key: Buffer): string {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  }

  try {
    return decode(deriveKey(secretOverride));
  } catch (error) {
    // Older deployments used the configured JWT secret before a dedicated key was set.
    const legacy = env.SUPABASE_JWT_SECRET;
    if (secretOverride !== undefined || !env.VTOP_CREDENTIALS_SECRET || legacy.length < 8 ||
        legacy === env.VTOP_CREDENTIALS_SECRET) throw error;
    return decode(deriveKey(legacy));
  }
}
