import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import { createRequireAuth, requireRole } from '../../plugins/auth.js';
import { buildHostelNotification, createHostelRequest } from './hostel.service.js';
import {
  checkWhatsAppGroupMember,
  configureWhatsAppGroup,
  createNotificationChannel,
  DELIVERY_UNCONFIRMED,
  WhatsAppMembershipUnavailable,
} from './notification-channel.js';
import { hostelTestPage } from './hostel-test-page.js';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const require = createRequire(import.meta.url);
const qrDecoderScript = readFile(require.resolve('jsqr'), 'utf8');
const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const cleaningBodySchema = z.preprocess(
  (value) => value === null || value === undefined ? {} : value,
  z.object({}).strict()
);
const maintenanceBodySchema = z.object({
  category: z.enum(['ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'INTERNET', 'OTHER']),
  description: z.string().trim().min(1).max(140),
  photoPath: z.string().min(1).max(500).optional(),
}).strict();

async function verifyPhotoUpload(userId: string, photoPath: string): Promise<void> {
  const expectedPrefix = `hostel/${userId}/`;
  if (
    !photoPath.startsWith(expectedPrefix) ||
    photoPath.includes('..') ||
    !/^[a-zA-Z0-9._-]+\.(jpe?g|png|webp)$/i.test(photoPath.slice(expectedPrefix.length))
  ) {
    throw Errors.badRequest('Photo path must refer to an image uploaded by this account.');
  }

  const storage = getSupabaseAdmin().storage.from(env.SUPABASE_STORAGE_BUCKET);
  const { data: file, error: infoError } = await storage.info(photoPath);
  if (infoError || !file) {
    throw Errors.serviceUnavailable('Unable to verify uploaded photo metadata.');
  }
  if (!PHOTO_CONTENT_TYPES.includes((file.contentType ?? '').toLowerCase())) {
    throw Errors.badRequest('Photo must be a JPEG, PNG, or WebP image.');
  }
  if (!file.size || file.size < 1 || file.size > MAX_PHOTO_BYTES) {
    throw Errors.badRequest('Photo must be no larger than 5 MB.');
  }
}

function hostelRequestRateLimit() {
  return {
    max: 10,
    timeWindow: '1 hour',
    groupId: 'hostel-requests',
    hook: 'preHandler' as const,
    keyGenerator: (request: { currentUser: { id: string } | null; ip: string }) =>
      request.currentUser?.id ?? request.ip,
  };
}

function hostelRequestResponse<T extends { room: string }>(request: T) {
  return { ...request, roomNumber: request.room };
}

async function requireHostelMemberLocation(
  user: { hostelBlock?: string | null; roomNumber?: string | null; phone?: string | null },
  target: 'cleaning' | 'maintenance'
): Promise<{ hostelBlock: string; roomNumber: string; awaitingMembership: boolean }> {
  const hostelBlock = user.hostelBlock?.trim();
  const roomNumber = user.roomNumber?.trim();
  const phone = user.phone?.trim();
  if (!hostelBlock || !roomNumber || !phone) {
    throw Errors.conflict(
      'Your hostel block, room number, and WhatsApp phone number are not set. Please save them first.'
    );
  }

  if (env.WHATSAPP_SENDER_URL && env.WHATSAPP_SENDER_SECRET) {
    let membership: { inGroup: boolean };
    try {
      membership = await checkWhatsAppGroupMember({ target, phone });
    } catch (err) {
      if (err instanceof WhatsAppMembershipUnavailable) return { hostelBlock, roomNumber, awaitingMembership: true };
      throw Errors.serviceUnavailable(
        err instanceof Error ? err.message : 'Unable to verify WhatsApp group membership.'
      );
    }
    if (!membership.inGroup) {
      throw Errors.forbidden(
        'Your phone number is not in the hostel WhatsApp group. Please join the group first.'
      );
    }
  }

  return { hostelBlock, roomNumber, awaitingMembership: false };
}

export async function registerHostelRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const enableHostelTestPage =
    env.NODE_ENV !== 'production' || env.HOSTEL_TEST_UI_ENABLED;
  const testSendPreHandlers =
    env.NODE_ENV === 'production'
      ? [requireAuth, requireRole('ADMIN')]
      : [requireAuth];

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/cleaning',
    preHandler: [requireAuth],
    config: { rateLimit: hostelRequestRateLimit() },
    schema: {
      tags: ['Hostel'],
      summary: 'Request room cleaning',
      body: cleaningBodySchema,
    },
    handler: async (request, reply) => {
      const user = request.currentUser!;
      const { hostelBlock, roomNumber, awaitingMembership } = await requireHostelMemberLocation(user, 'cleaning');

      const notification = buildHostelNotification({
        type: 'CLEANING',
        roomNumber,
        hostelBlock,
      });
      const created = await createHostelRequest({
        type: 'CLEANING',
        userId: user.id,
        roomNumber,
        notification,
        awaitingMembership,
      });
      reply.code(201);
      return { request: hostelRequestResponse(created), deliveryStatus: 'PENDING' as const, awaitingMembership };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/maintenance',
    preHandler: [requireAuth],
    config: { rateLimit: hostelRequestRateLimit() },
    schema: {
      tags: ['Hostel'],
      summary: 'Request room maintenance',
      body: maintenanceBodySchema,
    },
    handler: async (request, reply) => {
      const user = request.currentUser!;
      const { hostelBlock, roomNumber, awaitingMembership } = await requireHostelMemberLocation(user, 'maintenance');

      if (request.body.photoPath) await verifyPhotoUpload(user.id, request.body.photoPath);
      const notification = buildHostelNotification({
        type: 'MAINTENANCE',
        roomNumber,
        hostelBlock,
        category: request.body.category,
        description: request.body.description,
      });
      const created = await createHostelRequest({
        type: 'MAINTENANCE',
        userId: user.id,
        roomNumber,
        category: request.body.category,
        description: request.body.description,
        photoPath: request.body.photoPath,
        notification,
        awaitingMembership,
      });
      reply.code(201);
      return { request: hostelRequestResponse(created), deliveryStatus: 'PENDING' as const, awaitingMembership };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/hostel/requests',
    preHandler: [requireAuth],
    schema: {
      tags: ['Hostel'],
      summary: 'List the authenticated student’s hostel requests and delivery status',
    },
    handler: async (request) => {
      const requests = await getPrisma().hostelRequest.findMany({
        where: { userId: request.currentUser!.id },
        include: { outbox: { select: { status: true, whatsappMessageId: true, lastError: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return {
        requests: requests.map(({ outbox, ...hostelRequest }) => ({
          ...hostelRequestResponse(hostelRequest),
          deliveryStatus: outbox?.status === 'SENT' && !outbox.whatsappMessageId || outbox?.lastError === DELIVERY_UNCONFIRMED
            ? 'UNCONFIRMED'
            : outbox?.status === 'PENDING' && outbox.whatsappMessageId
              ? 'AWAITING_CONFIRMATION'
              : outbox?.status ?? 'PENDING',
        })),
      };
    },
  });

  if (enableHostelTestPage) {
    app.route({
      method: 'GET',
      url: '/hostel-test',
      schema: {
        tags: ['Hostel'],
        summary: 'Open the development WhatsApp test page',
        security: [],
      },
      handler: async (_request, reply) =>
        reply.type('text/html; charset=utf-8').send(hostelTestPage),
    });

    app.route({
      method: 'GET',
      url: '/hostel-test/qr-decoder.js',
      schema: {
        tags: ['Hostel'],
        summary: 'Serve the locally bundled QR image decoder',
        security: [],
      },
      handler: async (_request, reply) =>
        reply
          .type('application/javascript; charset=utf-8')
          .header('cache-control', 'public, max-age=3600')
          .send(await qrDecoderScript),
    });

    typed.route({
      method: 'POST',
      url: '/api/v1/hostel/groups/:target/invite',
      preHandler: [requireAuth, requireRole('ADMIN')],
      schema: {
        tags: ['Hostel'],
        summary: 'Configure a WhatsApp group from its invite QR (admin only)',
        params: z.object({ target: z.enum(['cleaning', 'maintenance']) }),
        body: z.object({
          inviteUrl: z.string().url().refine((value) => {
            try {
              const url = new URL(value);
              return (
                url.protocol === 'https:' &&
                url.hostname === 'chat.whatsapp.com' &&
                url.pathname.split('/').filter(Boolean).length === 1
              );
            } catch {
              return false;
            }
          }, 'Must be a WhatsApp group invite URL'),
        }).strict(),
      },
      handler: async (request) => {
        try {
          await configureWhatsAppGroup({
            target: request.params.target,
            inviteUrl: request.body.inviteUrl,
          });
        } catch {
          throw Errors.serviceUnavailable('Unable to configure the WhatsApp group. Check sender readiness.');
        }
        return { status: 'configured' as const, target: request.params.target };
      },
    });

    typed.route({
      method: 'POST',
      url: '/api/v1/hostel/test-delivery',
      preHandler: testSendPreHandlers,
      config: {
        rateLimit: {
          max: 1,
          timeWindow: '1 hour',
          groupId: 'hostel-test-delivery',
          hook: 'preHandler',
          keyGenerator: (request) => request.currentUser?.id ?? request.ip,
        },
      },
      schema: {
        tags: ['Hostel'],
        summary: 'Send a one-off WhatsApp test message (admin-only in enabled production)',
        body: z.object({
          target: z.enum(['cleaning', 'maintenance']),
          text: z.string().trim().min(1).max(140),
        }).strict(),
      },
      handler: async (request) => {
        try {
          const receipt = await createNotificationChannel().send(request.body);
          return { status: receipt.status, target: request.body.target };
        } catch {
          throw Errors.serviceUnavailable('WhatsApp test delivery failed; check sender readiness.');
        }
      },
    });
  }
}
