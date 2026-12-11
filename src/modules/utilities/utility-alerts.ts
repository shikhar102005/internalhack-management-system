import type { Notification, Prisma, UserProfile } from '../../generated/prisma/client.js';
import { classifyNotification } from '../notifications/notification.ranker.js';
import { notificationBus } from '../notifications/notification.service.js';
import { lostFoundMessageEvent } from '../../../shared/notification-events.js';

interface AlertInput {
  userId: string;
  eventType: string;
  title: string;
  body: string;
  reason: string;
  payload: Record<string, string | number>;
}

export async function saveUtilityAlert(tx: Prisma.TransactionClient, { reason, ...input }: AlertInput) {
  const module = 'UTILITIES';
  const preference = await tx.notificationPreference.findUnique({
    where: { userId_module: { userId: input.userId, module } },
  });
  return tx.notification.create({
    data: {
      ...input, module,
      ...classifyNotification(module, { matchesRequirement: true, requirementReason: reason }, preference ?? undefined),
    },
  });
}

export function publishUtilityAlerts(alerts: readonly Notification[]) {
  for (const alert of alerts) {
    if (alert.surface === 'HOME_PUSH' && alert.eventType !== lostFoundMessageEvent) {
      notificationBus.emit(`user:${alert.userId}`, alert);
    }
  }
}

export async function saveContactAlert(
  tx: Prisma.TransactionClient,
  sender: Pick<UserProfile, 'id' | 'fullName' | 'vitEmail'>,
  message: string,
  reference: { key: 'listingId' | 'matchId' | 'itemId'; id: string },
  alert: Pick<AlertInput, 'userId' | 'eventType' | 'title' | 'reason'>,
) {
  // Call inside the entity's lock. A retry must find the existing alert even after it is read.
  const previous = await tx.notification.findFirst({
    where: {
      userId: alert.userId,
      module: 'UTILITIES',
      eventType: alert.eventType,
      AND: [
        { payload: { path: [reference.key], equals: reference.id } },
        { payload: { path: ['senderId'], equals: sender.id } },
      ],
    },
    select: { id: true },
  });
  if (previous) return null;
  return saveUtilityAlert(tx, {
    ...alert,
    body: `${sender.fullName}: ${message}\nReply to: ${sender.vitEmail}`,
    payload: { [reference.key]: reference.id, senderId: sender.id },
  });
}
