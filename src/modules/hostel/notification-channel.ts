import { env } from '../../config/env.js';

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
const SENDER_TIMEOUT_MS = 10_000;
const TEXT_SEND_TIMEOUT_MS = 52_000;
const PHOTO_SEND_TIMEOUT_MS = 55_000;

export class UnconfirmedWhatsAppDelivery extends Error {
  constructor() {
    super(DELIVERY_UNCONFIRMED);
  }
}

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
      signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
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
  const check = () => fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(SENDER_TIMEOUT_MS / 2),
    headers: {
      'content-type': 'application/json',
      'x-secret': senderSecret,
    },
    body: JSON.stringify({ phone }),
  });
  let response = await check().catch(() => null);
  if (!response || [502, 503, 504].includes(response.status)) {
    await response?.body?.cancel().catch(() => undefined);
    response = await check().catch(() => null);
  }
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

export function normalizeHostelWhatsAppPhone(phone: string): string {
  const input = phone.trim();
  if (!/^\+?[\d() .-]+$/.test(input)) return input;
  const digits = input.replace(/\D/g, '');
  if (input.startsWith('+')) return '+' + digits;
  if (digits.startsWith('00')) return '+' + digits.slice(2);
  if (/^0[6-9]\d{9}$/.test(digits)) return '+91' + digits.slice(1);
  if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
  return input;
}
