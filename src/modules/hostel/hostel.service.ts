import type {
  HostelMaintenanceCategory,
  HostelRequestType,
} from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import {
  NOTIFICATION_CHANNEL_NAME,
  type HostelNotificationMessage,
} from './notification-channel.js';

const CLEANING_COOLDOWN_MS = 2 * 60 * 60 * 1000;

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

  const message: HostelNotificationMessage = {
    target: 'maintenance',
    text: `Maintenance required | Room ${params.roomNumber} | Issue: ${params.category} | Details: ${params.description}`,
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
}) {
  const prisma = getPrisma();
  const now = new Date();

  return prisma.$transaction(async (transaction) => {
    if (params.type === 'CLEANING') {
      await transaction.$queryRaw`
        SELECT id FROM user_profiles WHERE id = ${params.userId}::uuid FOR UPDATE
      `;
      const recentRequest = await transaction.hostelRequest.findFirst({
        where: {
          userId: params.userId,
          type: 'CLEANING',
          createdAt: { gte: new Date(now.getTime() - CLEANING_COOLDOWN_MS) },
        },
        select: { id: true },
      });
      if (recentRequest) {
        throw Errors.tooManyRequests('A room cleaning request was already submitted in the last 2 hours.');
      }
    }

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
        payload: { ...params.notification },
      },
    });

    return request;
  });
}
