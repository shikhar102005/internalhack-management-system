import { z } from 'zod';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { hostelWhatsAppPhonePattern, normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.js';
export { normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.js';

export interface HostelNotificationMessage {
  target: 'cleaning' | 'maintenance';
  text: string;
  imageUrl?: string;
}

export interface NotificationChannel {
  send(message: HostelNotificationMessage): Promise<{ messageId: string; status: 'confirmed' | 'awaiting_confirmation' }>;
  checkDelivery(target: HostelNotificationMessage['target'], messageId: string): Promise<'confirmed' | 'awaiting_confirmation' | 'failed'>;
}

export const NOTIFICATION_CHANNEL_NAME = 'whatsappGroup';
export const DELIVERY_UNCONFIRMED = 'WhatsApp delivery could not be verified.';
// Membership and invite checks run in the request path. Keep a stalled Chromium
// sender from holding a student's request open for several retry windows.
const SENDER_TIMEOUT_MS = 4_000;
const TEXT_SEND_TIMEOUT_MS = 52_000;
const PHOTO_SEND_TIMEOUT_MS = 55_000;

export class UnconfirmedWhatsAppDelivery extends Error {
  constructor() {
    super(DELIVERY_UNCONFIRMED);
  }
}

export class DeferredWhatsAppDelivery extends Error {}

export class WhatsAppMembershipUnavailable extends Error {
  constructor() { super('WhatsApp membership verification is temporarily unavailable.'); }
}

export function createNotificationChannel(
  fetcher: typeof fetch = fetch
): NotificationChannel {
  return {
    async send(message) {
      if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
        throw new Error('WhatsApp sender is not configured.');
      }

      const response = await fetcher(
        `${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/send`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(message.imageUrl ? PHOTO_SEND_TIMEOUT_MS : TEXT_SEND_TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            'x-secret': env.WHATSAPP_SENDER_SECRET,
          },
          body: JSON.stringify(message),
        }
      ).catch(() => { throw new UnconfirmedWhatsAppDelivery(); });
      const receipt = await response.json().catch(() => null) as { messageId?: unknown; status?: unknown } | null;
      if (!response.ok) {
        if (response.status === 503 && receipt?.status === 'deferred') {
          throw new DeferredWhatsAppDelivery('The WhatsApp sender is temporarily busy.');
        }
        if (receipt?.status === 'unconfirmed' || ([500, 502, 504].includes(response.status) && receipt?.status !== 'retryable')) {
          throw new UnconfirmedWhatsAppDelivery();
        }
        throw new Error(`WhatsApp sender returned HTTP ${response.status}.`);
      }
      if (typeof receipt?.messageId !== 'string' || !/^[a-zA-Z0-9_.:@-]{1,240}$/.test(receipt.messageId) ||
          (receipt.status !== 'confirmed' && receipt.status !== 'awaiting_confirmation')) {
        throw new UnconfirmedWhatsAppDelivery();
      }
      return { messageId: receipt.messageId, status: receipt.status };
    },
    async checkDelivery(target, messageId) {
      if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) throw new Error('WhatsApp sender is not configured.');
      const response = await fetcher(`${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/delivery-status`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
        headers: { 'content-type': 'application/json', 'x-secret': env.WHATSAPP_SENDER_SECRET },
        body: JSON.stringify({ target, messageId }),
      });
      if (!response.ok) throw new Error('WhatsApp confirmation is temporarily unavailable.');
      const receipt = await response.json() as { status?: unknown } | null;
      if (receipt?.status === 'confirmed' || receipt?.status === 'failed') return receipt.status;
      return 'awaiting_confirmation';
    },
  };
}

export async function configureWhatsAppGroup(params: {
  target: 'cleaning' | 'maintenance';
  inviteUrl: string;
}): Promise<void> {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    throw new Error('WhatsApp sender is not configured.');
  }

  const response = await fetch(
    `${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/groups/${params.target}/invite`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(32_000),
      headers: {
        'content-type': 'application/json',
        'x-secret': env.WHATSAPP_SENDER_SECRET,
      },
      body: JSON.stringify({ inviteUrl: params.inviteUrl }),
    }
  );
  if (!response.ok) {
    throw new Error(`WhatsApp sender returned HTTP ${response.status}.`);
  }
  membershipCache.clear();
  membershipRetryAfter.delete(params.target);
}

export async function getWhatsAppGroupStatus(): Promise<{ ready: boolean; deliveryReceipts?: boolean; cleaningConfigured: boolean; maintenanceConfigured: boolean }> {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    throw new Error('WhatsApp sender is not configured.');
  }

  const response = await fetch(
    `${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/groups/status`,
    {
      headers: { 'x-secret': env.WHATSAPP_SENDER_SECRET },
      redirect: 'error',
      signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
    }
  );
  if (!response.ok) {
    throw new Error(`WhatsApp sender returned HTTP ${response.status}.`);
  }
  return response.json() as ReturnType<typeof getWhatsAppGroupStatus>;
}

const whatsappDeviceState = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['ready', 'connecting', 'waiting', 'code_pending']) }),
  z.object({ state: z.literal('qr'), image: z.string().max(512_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }),
  z.object({ state: z.literal('code'), code: z.string().regex(/^[A-Z0-9]{8}$/) }),
]);

export async function getWhatsAppDevicePairing(phone?: string): Promise<z.infer<typeof whatsappDeviceState>> {
  const { WHATSAPP_SENDER_URL: senderUrl, WHATSAPP_SENDER_SECRET: senderSecret } = env;
  const unavailable = () => Errors.serviceUnavailable('The WhatsApp sender is unavailable. Try again in a moment.');
  if (!senderUrl || !senderSecret) throw unavailable();
  const response = await fetch(`${senderUrl.replace(/\/+$/, '')}/device-pairing`, {
    method: phone ? 'POST' : 'GET',
    headers: { 'x-secret': senderSecret, ...(phone ? { 'content-type': 'application/json' } : {}) },
    ...(phone ? { body: JSON.stringify({ phone }) } : {}),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(phone ? 45_000 : SENDER_TIMEOUT_MS),
  }).catch(() => { throw unavailable(); });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 429) throw Errors.tooManyRequests('Wait 30 seconds before requesting another code.');
    if (phone && response.status === 502) throw Errors.serviceUnavailable('WhatsApp could not issue a code. Check the number or try a QR code.');
    throw unavailable();
  }
  const parsed = whatsappDeviceState.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw unavailable();
  return parsed.data;
}

export async function getWhatsAppGroupInvite(target: HostelNotificationMessage['target']): Promise<
  { status: 'ready'; inviteUrl: string } | { status: 'permission' | 'unavailable' }
> {
  const configured = target === 'cleaning' ? env.HOSTEL_CLEANING_INVITE_URL : env.HOSTEL_MAINTENANCE_INVITE_URL;
  if (configured) return { status: 'ready', inviteUrl: configured };
  const { WHATSAPP_SENDER_URL: senderUrl, WHATSAPP_SENDER_SECRET: senderSecret } = env;
  if (!senderUrl || !senderSecret) return { status: 'unavailable' };

  const response = await fetch(`${senderUrl.replace(/\/+$/, '')}/groups/${target}/invite`, {
    headers: { 'x-secret': senderSecret },
    redirect: 'error',
    signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => undefined);
    return { status: response?.status === 403 ? 'permission' : 'unavailable' };
  }
  const body = await response.json().catch(() => null) as { inviteCode?: unknown } | null;
  if (typeof body?.inviteCode !== 'string' || !/^[A-Za-z0-9]{8,128}$/.test(body.inviteCode)) {
    return { status: 'unavailable' };
  }
  return { status: 'ready', inviteUrl: 'https://chat.whatsapp.com/' + body.inviteCode };
}

export async function checkWhatsAppGroupMember(params: {
  target: 'cleaning' | 'maintenance';
  phone: string;
}): Promise<{ inGroup: boolean }> {
  const { WHATSAPP_SENDER_URL: senderUrl, WHATSAPP_SENDER_SECRET: senderSecret } = env;
  if (!senderUrl || !senderSecret) {
    throw new Error('WhatsApp sender is not configured.');
  }

  const phone = normalizeHostelWhatsAppPhone(params.phone);
  const endpoint = `${senderUrl.replace(/\/+$/, '')}/groups/${params.target}/check-member`;
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
    headers: {
      'content-type': 'application/json',
      'x-secret': senderSecret,
    },
    body: JSON.stringify({ phone }),
  });
  if (!response || [502, 503, 504].includes(response.status)) {
    await response?.body?.cancel().catch(() => undefined);
    throw new WhatsAppMembershipUnavailable();
  }
  if (!response.ok) {
    let message = `WhatsApp sender returned HTTP ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }
  const body = await response.json().catch(() => null) as { inGroup?: unknown } | null;
  if (typeof body?.inGroup !== 'boolean') {
    throw new WhatsAppMembershipUnavailable();
  }
  return { inGroup: body.inGroup };
}

export type HostelMembership = 'member' | 'not_member' | 'unavailable';

const membershipCache = new Map<string, { status: HostelMembership; expiresAt: number }>();
const pendingMembershipChecks = new Map<string, Promise<HostelMembership>>();
const membershipRetryAfter = new Map<HostelNotificationMessage['target'], number>();

export function resumeHostelMembershipChecks(): void {
  membershipRetryAfter.clear();
}

export async function getHostelMembership(params: {
  target: HostelNotificationMessage['target'];
  phone: string;
  refresh?: boolean;
}): Promise<HostelMembership> {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) return 'unavailable';
  const phone = normalizeHostelWhatsAppPhone(params.phone);
  if (!hostelWhatsAppPhonePattern.test(phone)) return 'not_member';
  const key = [params.target, phone].join(':');
  const now = Date.now();
  const cached = membershipCache.get(key);
  if (!params.refresh && cached && cached.expiresAt > now) return cached.status;
  const pending = pendingMembershipChecks.get(key);
  if (pending) return pending;
  if ((membershipRetryAfter.get(params.target) ?? 0) > now || pendingMembershipChecks.size >= 4) return 'unavailable';

  const check = checkWhatsAppGroupMember({ target: params.target, phone }).then(({ inGroup }) => {
    const status = inGroup ? 'member' : 'not_member';
    membershipCache.delete(key);
    if (membershipCache.size >= 2_000) {
      const oldest = membershipCache.keys().next().value;
      if (oldest) membershipCache.delete(oldest);
    }
    membershipCache.set(key, { status, expiresAt: Date.now() + (inGroup ? 60_000 : 10_000) });
    return status;
  }, () => {
    membershipRetryAfter.set(params.target, Date.now() + SENDER_TIMEOUT_MS * 2);
    return 'unavailable' as const;
  }).finally(() => pendingMembershipChecks.delete(key));
  pendingMembershipChecks.set(key, check);
  return check;
}
