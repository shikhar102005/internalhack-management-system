import type {
  HostelMaintenanceCategory,
  HostelRequestType,
} from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import {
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

export async function createHostelRequest(params: {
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
  }, { isolationLevel: 'ReadCommitted' });
}
