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

export async function getWhatsAppGroupStatus(): Promise<{ cleaningConfigured: boolean }> {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    throw new Error('WhatsApp sender is not configured.');
  }

  const response = await fetch(
    `${env.WHATSAPP_SENDER_URL.replace(/\/+$/, '')}/groups/status`,
    { headers: { 'x-secret': env.WHATSAPP_SENDER_SECRET } }
  );
  if (!response.ok) {
    throw new Error(`WhatsApp sender returned HTTP ${response.status}.`);
  }
  return response.json() as Promise<{ cleaningConfigured: boolean }>;
}
