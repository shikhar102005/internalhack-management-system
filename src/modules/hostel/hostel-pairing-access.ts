import { createHmac, timingSafeEqual } from 'node:crypto';

export const hostelPairingGrantLifetimeMs = 60 * 60 * 1_000;
type PairingScope = 'signed-in' | 'qr';

export function signHostelPairingGrant(secret: string, expiresAt: number, scope: PairingScope = 'signed-in'): string {
  const context = scope === 'qr' ? 'vitsy:hostel-device-qr:v1' : 'vitsy:hostel-device-pairing:v1';
  const digest = createHmac('sha256', secret).update(`${context}:${expiresAt}`).digest('base64url');
  return `${expiresAt}.${digest}`;
}

export function hasHostelPairingGrant(grant: unknown, secret: string | undefined, scope: PairingScope = 'signed-in'): boolean {
  if (!secret || typeof grant !== 'string' || !/^\d{13}\.[A-Za-z0-9_-]{43}$/.test(grant)) return false;
  const expiresAt = Number(grant.slice(0, 13));
  const now = Date.now();
  if (expiresAt <= now || expiresAt - now > hostelPairingGrantLifetimeMs) return false;
  return timingSafeEqual(Buffer.from(grant), Buffer.from(signHostelPairingGrant(secret, expiresAt, scope)));
}
