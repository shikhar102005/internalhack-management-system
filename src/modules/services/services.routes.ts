import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { directoryCategories, listVitDirectory } from './vit-directory.js';

const storedFacilityCategories = z.enum(['CAFE', 'SPORTS_COURT', 'GYM', 'ATM', 'MEDICAL', 'LIBRARY', 'OTHER']);

async function notifyLaundrySubscribers(facilityId: string, facilityName: string, available: number) {
  if (available <= 0) return;
  const prisma = getPrisma();
  const subs = await prisma.laundrySubscription.findMany({
    where: { facilityId, isActive: true },
  });

  await Promise.all(
    subs.map((sub) =>
      dispatchNotification({
        userId: sub.userId,
        module: 'SERVICES',
        eventType: 'LAUNDRY_AVAILABLE',
        title: `Machines free at ${facilityName}`,
        body: `${available} laundry machine(s) are now available.`,
        contextIds: { laundryFacilityId: facilityId },
        payload: { facilityId, availableMachines: available },
      })
    )
  );
}

/**
 * Registers Module 8 (Campus Services: Laundry Tracking & Campus Directory) routes.
 */
export async function registerServicesRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/services/laundry',
    schema: {
      tags: ['Services'],
      summary: 'View laundry facilities, machine availability, and update source (AUTOMATED/STAFF/STUDENT)',
      security: [],
    },
    handler: async () => {
      const prisma = getPrisma();
      const facilities = await prisma.laundryFacility.findMany({
        include: { updatedByUser: { select: { id: true, fullName: true, role: true } } },
        orderBy: { name: 'asc' },
      });
      return { facilities };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/services/laundry/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Services'],
      summary: 'Manually update laundry machine availability (STAFF or STUDENT crowd-report)',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        availableMachines: z.number().int().min(0),
        status: z.enum(['AVAILABLE', 'BUSY', 'MAINTENANCE']),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const facility = await prisma.laundryFacility.findUnique({ where: { id: request.params.id } });
      if (!facility) throw Errors.notFound('Laundry facility');

      const clampedAvailable = Math.min(request.body.availableMachines, facility.totalMachines);
      const source =
        request.currentUser!.role === 'STAFF' || request.currentUser!.role === 'ADMIN'
          ? 'STAFF'
          : 'STUDENT';

      const updated = await prisma.laundryFacility.update({
        where: { id: facility.id },
        data: {
          availableMachines: clampedAvailable,
          status: request.body.status,
          source,
          updatedByUserId: request.currentUser!.id,
        },
      });

      await notifyLaundrySubscribers(updated.id, updated.name, updated.availableMachines);
      return { facility: updated };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/services/laundry/:id/webhook',
    schema: {
      tags: ['Services'],
      summary: 'Automated laundry machine telemetry webhook authenticated by x-webhook-secret',
      security: [],
      params: z.object({ id: z.string().uuid() }),
      headers: z.object({ 'x-webhook-secret': z.string().min(1) }),
      body: z.object({
        availableMachines: z.number().int().min(0),
        status: z.enum(['AVAILABLE', 'BUSY', 'MAINTENANCE']),
      }),
    },
    handler: async (request) => {
      if (request.headers['x-webhook-secret'] !== env.LAUNDRY_WEBHOOK_SECRET) {
        throw Errors.unauthorized('Invalid laundry webhook secret.');
      }

      const prisma = getPrisma();
      const facility = await prisma.laundryFacility.findUnique({ where: { id: request.params.id } });
      if (!facility) throw Errors.notFound('Laundry facility');

      const clampedAvailable = Math.min(request.body.availableMachines, facility.totalMachines);
      const updated = await prisma.laundryFacility.update({
        where: { id: facility.id },
        data: {
          availableMachines: clampedAvailable,
          status: request.body.status,
          source: 'AUTOMATED',
        },
      });

      await notifyLaundrySubscribers(updated.id, updated.name, updated.availableMachines);
      return { facility: updated };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/services/laundry/:id/subscribe',
    preHandler: [requireAuth],
    schema: {
      tags: ['Services'],
      summary: 'Subscribe to Tier 1 alerts when machines free up at a laundry room',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const facility = await prisma.laundryFacility.findUnique({ where: { id: request.params.id } });
      if (!facility) throw Errors.notFound('Laundry facility');

      const subscription = await prisma.laundrySubscription.upsert({
        where: {
          userId_facilityId: { userId: request.currentUser!.id, facilityId: facility.id },
        },
        update: { isActive: true },
        create: {
          userId: request.currentUser!.id,
          facilityId: facility.id,
          isActive: true,
        },
      });
      reply.code(201);
      return { subscription };
    },
  });

  typed.route({
    method: 'DELETE',
    url: '/api/v1/services/laundry/:id/subscribe',
    preHandler: [requireAuth],
    schema: {
      tags: ['Services'],
      summary: 'Unsubscribe from laundry availability alerts',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      await prisma.laundrySubscription.deleteMany({
        where: { userId: request.currentUser!.id, facilityId: request.params.id },
      });
      return { unsubscribed: true };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/services/directory',
    schema: {
      tags: ['Services'],
      summary: 'Campus directory of cafes, sports courts, libraries, gyms, and ATMs',
      security: [],
      querystring: z.object({
        category: z
          .enum(directoryCategories)
          .optional(),
        source: z.literal('vit').optional(),
        availableOnly: z
          .enum(['true', 'false'])
          .optional()
          .transform((v) => v === 'true'),
        q: z.string().optional(),
      }),
    },
    handler: async (request) => {
      if (request.query.source === 'vit') {
        const { category, availableOnly, q } = request.query;
        const query = q?.trim().toLowerCase();
        const facilities = (await listVitDirectory()).filter((place) =>
          (!category || place.category === category) && (!availableOnly || place.isAvailable === true) &&
          (!query || [place.name, place.locationText, ...place.aliases].some((text) => text.toLowerCase().includes(query))));
        return { facilities };
      }
      const storedCategory = storedFacilityCategories.optional().safeParse(request.query.category);
      if (!storedCategory.success) return { facilities: [] };
      const prisma = getPrisma();
      const facilities = await prisma.campusFacility.findMany({
        where: {
          ...(storedCategory.data ? { category: storedCategory.data } : {}),
          ...(request.query.availableOnly ? { isAvailable: true } : {}),
          ...(request.query.q
            ? {
                OR: [
                  { name: { contains: request.query.q, mode: 'insensitive' } },
                  { locationText: { contains: request.query.q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: { building: { select: { id: true, code: true, name: true } } },
        orderBy: { name: 'asc' },
      });
      return { facilities };
    },
  });
}
