import { env } from '../../config/env.js';

export interface HostelNotificationMessage {
  target: 'cleaning' | 'maintenance';
  text: string;
  imageUrl?: string;
}

export interface NotificationChannel {
  send(message: HostelNotificationMessage): Promise<void>;
}

export const NOTIFICATION_CHANNEL_NAME = 'whatsappGroup';
const SENDER_TIMEOUT_MS = 10_000;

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
          signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            'x-secret': env.WHATSAPP_SENDER_SECRET,
          },
          body: JSON.stringify(message),
        }
      );
      if (!response.ok) {
        throw new Error(`WhatsApp sender returned HTTP ${response.status}.`);
      }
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

export async function getWhatsAppGroupStatus(): Promise<{ ready: boolean; cleaningConfigured: boolean; maintenanceConfigured: boolean }> {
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
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    throw new Error('WhatsApp sender is not configured.');
  }

  const response = await fetch(
    `${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/groups/${params.target}/check-member`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(SENDER_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'x-secret': env.WHATSAPP_SENDER_SECRET,
      },
      body: JSON.stringify({ phone: params.phone }),
    }
  );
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
  return response.json() as Promise<{ inGroup: boolean }>;
}
