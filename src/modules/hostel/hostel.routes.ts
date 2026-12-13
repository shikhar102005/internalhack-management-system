import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hostelWhatsAppPhonePattern, normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.js';
import { env } from '../../config/env.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { buildHostelNotification, createHostelRequest, findHostelRequest, hostelDeliverySelection, hostelDeliveryStatus } from './hostel.service.js';
import {
  getHostelMembership,
  getWhatsAppGroupInvite,
} from './notification-channel.js';
import { registerHostelAdminRoutes } from './hostel-admin.routes.js';
import { hostelSenderAvailability } from './outbox.worker.js';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const cleaningBodySchema = z.preprocess(
  (value) => value === null || value === undefined ? {} : value,
  z.object({ requestId: z.string().uuid().optional() }).strict()
);
const maintenanceBodySchema = z.object({
  requestId: z.string().uuid().optional(),
  category: z.enum(['ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'INTERNET', 'OTHER']),
  description: z.string().trim().min(1).max(140),
  photoPath: z.string().min(1).max(500).optional(),
}).strict();
const verificationBodySchema = z.preprocess(
  value => value ?? {},
  z.object({
    phone: z.string().trim().max(24).transform(normalizeHostelWhatsAppPhone)
      .pipe(z.string().regex(hostelWhatsAppPhonePattern, 'Enter a valid WhatsApp number with its country code.'))
      .optional(),
  }).strict()
);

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

function hostelWriteResponse(
  request: { room: string; outbox?: Parameters<typeof hostelDeliveryStatus>[0] },
  awaitingMembership = false,
) {
  const { outbox, ...ticket } = request;
  const deliveryStatus = hostelDeliveryStatus(outbox);
  return { request: hostelRequestResponse({ ...ticket, deliveryStatus }), deliveryStatus, awaitingMembership };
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

  const membership = await getHostelMembership({ target, phone });
  if (membership === 'not_member') {
    throw Errors.forbidden('Join the hostel WhatsApp group with your saved number, then try again.');
  }
  return { hostelBlock, roomNumber, awaitingMembership: membership === 'unavailable' };
}

export async function registerHostelRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/verify-whatsapp',
    preHandler: [requireAuth],
    config: { rateLimit: { ...hostelRequestRateLimit(), groupId: 'hostel-verification' } },
    schema: {
      tags: ['Hostel'],
      summary: 'Save or verify the student’s phone number against both hostel WhatsApp groups',
      body: verificationBodySchema,
    },
    handler: async (request, reply) => {
      const user = request.currentUser!;
      const phone = request.body.phone ?? normalizeHostelWhatsAppPhone(user.phone ?? '');
      if (!hostelWhatsAppPhonePattern.test(phone)) {
        throw Errors.badRequest('Save a valid WhatsApp phone number before verifying membership.');
      }
      reply.header('Cache-Control', 'private, no-store');
      if (request.body.phone && request.body.phone !== user.phone) {
        await getPrisma().userProfile.update({
          where: { id: user.id },
          data: { phone },
          select: { id: true },
        });
      }
      const [cleaning, maintenance] = await Promise.all([
        getHostelMembership({ target: 'cleaning', phone, refresh: true }),
        getHostelMembership({ target: 'maintenance', phone, refresh: true }),
      ]);
      return {
        phone,
        cleaning: { status: cleaning, inviteUrl: env.HOSTEL_CLEANING_INVITE_URL ?? null },
        maintenance: { status: maintenance, inviteUrl: env.HOSTEL_MAINTENANCE_INVITE_URL ?? null },
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/groups/:target/join-link',
    preHandler: [requireAuth],
    config: { rateLimit: { ...hostelRequestRateLimit(), groupId: 'hostel-join-link' } },
    schema: {
      tags: ['Hostel'],
      summary: 'Get an invitation for one of the configured hostel WhatsApp groups',
      params: z.object({ target: z.enum(['cleaning', 'maintenance']) }),
    },
    handler: async (request, reply) => {
      const student = request.currentUser!;
      if (!student.hostelBlock?.trim() || !student.roomNumber?.trim() ||
          !hostelWhatsAppPhonePattern.test(normalizeHostelWhatsAppPhone(student.phone ?? ''))) {
        throw Errors.conflict('Save your hostel room and WhatsApp number before requesting a group invite.');
      }
      reply.header('Cache-Control', 'private, no-store');
      const result = await getWhatsAppGroupInvite(request.params.target);
      switch (result.status) {
        case 'ready': return { inviteUrl: result.inviteUrl };
        case 'permission':
          throw new AppError(409, 'HOSTEL_INVITE_PERMISSION', 'Ask a hostel group admin for an invite. The linked WhatsApp account could not get one.');
        case 'unavailable':
          throw Errors.serviceUnavailable('WhatsApp invites are unavailable right now. Try again when the sender reconnects.');
      }
    },
  });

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
      const prior = await findHostelRequest(user.id, request.body.requestId, 'CLEANING');
      if (prior) return hostelWriteResponse(prior);
      const { hostelBlock, roomNumber, awaitingMembership } = await requireHostelMemberLocation(user, 'cleaning');

      const notification = buildHostelNotification({
        type: 'CLEANING',
        roomNumber,
        hostelBlock,
      });
      const created = await createHostelRequest({
        type: 'CLEANING',
        id: request.body.requestId,
        userId: user.id,
        roomNumber,
        notification,
        awaitingMembership,
      });
      reply.code(201);
      return hostelWriteResponse(created, awaitingMembership);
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
      const prior = await findHostelRequest(user.id, request.body.requestId, 'MAINTENANCE');
      if (prior) return hostelWriteResponse(prior);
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
        id: request.body.requestId,
        userId: user.id,
        roomNumber,
        category: request.body.category,
        description: request.body.description,
        photoPath: request.body.photoPath,
        notification,
        awaitingMembership,
      });
      reply.code(201);
      return hostelWriteResponse(created, awaitingMembership);
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/hostel/requests',
    preHandler: [requireAuth],
    schema: {
      tags: ['Hostel'],
      querystring: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }),
      summary: 'List the authenticated student’s hostel requests and delivery status',
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const requests = await getPrisma().hostelRequest.findMany({
        where: { userId: request.currentUser!.id },
        include: { outbox: { select: hostelDeliverySelection } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: request.query.limit,
      });
      return {
        senderAvailable: hostelSenderAvailability(app),
        requests: requests.map(({ outbox, ...hostelRequest }) => ({
          ...hostelRequestResponse(hostelRequest),
          deliveryStatus: hostelDeliveryStatus(outbox),
        })),
      };
    },
  });

  registerHostelAdminRoutes(app);
}
