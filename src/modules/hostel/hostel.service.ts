import type {
  HostelMaintenanceCategory,
  HostelRequestType,
} from '../../generated/prisma/enums.js';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import {
  DELIVERY_UNCONFIRMED,
  NOTIFICATION_CHANNEL_NAME,
  type HostelNotificationMessage,
} from './notification-channel.js';

export function buildHostelNotification(params: {
  type: HostelRequestType;
  roomNumber: string;
  hostelBlock?: string | null;
  category?: HostelMaintenanceCategory;
  description?: string;
  imageUrl?: string;
}): HostelNotificationMessage {
  if (params.type === 'CLEANING') {
    const location = params.hostelBlock
      ? `${params.hostelBlock}, Room ${params.roomNumber}`
      : params.roomNumber;
    return {
      target: 'cleaning',
      text: `Room cleaning required: ${location}`,
    };
  }

  const location = params.hostelBlock
    ? `${params.hostelBlock}, Room ${params.roomNumber}`
    : `Room ${params.roomNumber}`;
  const message: HostelNotificationMessage = {
    target: 'maintenance',
    text: `Maintenance required | ${location} | Issue: ${params.category} | Details: ${params.description}`,
  };
  if (params.imageUrl) message.imageUrl = params.imageUrl;
  return message;
}

export const hostelDeliverySelection = { status: true, whatsappMessageId: true, lastError: true } as const;

export function hostelDeliveryStatus(outbox?: { status: string; whatsappMessageId?: string | null; lastError?: string | null } | null) {
  if ((outbox?.status === 'SENT' && !outbox.whatsappMessageId) || outbox?.lastError === DELIVERY_UNCONFIRMED) return 'UNCONFIRMED';
  if (outbox?.status === 'PENDING' && outbox.whatsappMessageId) return 'AWAITING_CONFIRMATION';
  return outbox?.status ?? 'PENDING';
}

export async function findHostelRequest(userId: string, id: string | undefined, type: HostelRequestType) {
  if (!id) return null;
  return getPrisma().hostelRequest.findFirst({
    where: { id, userId, type },
    include: { outbox: { select: hostelDeliverySelection } },
  });
}

export async function createHostelRequest(params: {
  id?: string;
  type: HostelRequestType;
  userId: string;
  roomNumber: string;
  category?: HostelMaintenanceCategory;
  description?: string;
  photoPath?: string;
  notification: HostelNotificationMessage;
  awaitingMembership?: boolean;
}) {
  const prisma = getPrisma();

  return prisma.$transaction(async (transaction) => {
    const request = await transaction.hostelRequest.create({
      data: {
        id: params.id,
        type: params.type,
        userId: params.userId,
        room: params.roomNumber,
        category: params.category,
        description: params.description,
        photoPath: params.photoPath,
      },
    });

    await transaction.notificationOutbox.create({
      data: {
        hostelRequestId: request.id,
        channel: NOTIFICATION_CHANNEL_NAME,
        payload: { ...params.notification, ...(params.awaitingMembership ? { verifyMembership: true } : {}) },
      },
    });

    return request;
  }, { isolationLevel: 'ReadCommitted' }).catch(async (error: unknown) => {
    if (!params.id || (error as { code?: string }).code !== 'P2002') throw error;
    const prior = await findHostelRequest(params.userId, params.id, params.type);
    if (!prior) throw Errors.conflict('This request ID is already in use.');
    return prior;
  });
}
