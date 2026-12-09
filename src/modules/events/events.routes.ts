import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth, requireRole } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { registerOnExternalVtopEvent } from '../integration/vtop-live.service.js';

/**
 * Registers Module 6 (Events, Clubs & Student Meetups) routes.
 */
export async function registerEventsRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/events/clubs',
    schema: {
      tags: ['Events'],
      summary: 'List campus clubs and communities',
      security: [],
    },
    handler: async () => {
      const prisma = getPrisma();
      const clubs = await prisma.club.findMany({
        include: {
          admin: { select: { id: true, fullName: true } },
          _count: { select: { events: true } },
        },
        orderBy: { name: 'asc' },
      });
      return { clubs };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/events/clubs',
    preHandler: [requireAuth, requireRole('CLUB_ADMIN', 'ADMIN')],
    schema: {
      tags: ['Events'],
      summary: 'Register a campus club/community (CLUB_ADMIN or ADMIN only)',
      body: z.object({
        name: z.string().min(2).max(100),
        category: z.string().min(2).max(50),
        description: z.string().min(5).max(600),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const club = await prisma.club.create({
        data: {
          name: request.body.name,
          category: request.body.category.toUpperCase(),
          description: request.body.description,
          adminUserId: request.currentUser!.id,
        },
      });
      reply.code(201);
      return { club };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/events',
    schema: {
      tags: ['Events'],
      summary: 'List campus events with capacity, seat availability, and registration links',
      security: [],
      querystring: z.object({
        upcomingOnly: z
          .enum(['true', 'false'])
          .optional()
          .transform((v) => v !== 'false'),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const events = await prisma.campusEvent.findMany({
        where: request.query.upcomingOnly ? { endsAt: { gte: new Date() } } : undefined,
        include: {
          club: { select: { id: true, name: true, category: true } },
          building: { select: { id: true, code: true, name: true } },
          _count: {
            select: { registrations: { where: { status: 'REGISTERED' } } },
          },
        },
        orderBy: { startsAt: 'asc' },
      });

      return {
        events: events.map((ev) => ({
          ...ev,
          registeredCount: ev._count.registrations,
          seatsRemaining: Math.max(0, ev.capacity - ev._count.registrations),
        })),
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/events',
    preHandler: [requireAuth, requireRole('CLUB_ADMIN', 'ADMIN')],
    schema: {
      tags: ['Events'],
      summary: 'Publish a campus event (CLUB_ADMIN or ADMIN only)',
      body: z.object({
        clubId: z.string().uuid().optional(),
        title: z.string().min(3).max(140),
        description: z.string().min(5).max(1000),
        venue: z.string().min(2).max(140),
        buildingId: z.string().uuid().optional(),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
        capacity: z.number().int().min(1).max(10000),
        registrationUrl: z.string().url().optional(),
        isInternalRegistration: z.boolean().default(true),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const event = await prisma.campusEvent.create({
        data: {
          clubId: request.body.clubId ?? null,
          title: request.body.title,
          description: request.body.description,
          venue: request.body.venue,
          buildingId: request.body.buildingId ?? null,
          startsAt: new Date(request.body.startsAt),
          endsAt: new Date(request.body.endsAt),
          capacity: request.body.capacity,
          registrationUrl: request.body.registrationUrl,
          isInternalRegistration: request.body.isInternalRegistration,
        },
      });
      reply.code(201);
      return { event };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/events/:id/register',
    preHandler: [requireAuth],
    schema: {
      tags: ['Events'],
      summary: 'Register for a campus event with atomic seat capacity enforcement',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser!.id;
      const eventId = request.params.id;

      const targetEvent = await prisma.campusEvent.findUnique({ where: { id: eventId } });
      if (!targetEvent) throw Errors.notFound('Campus event');

      let vtopSyncMessage: string | undefined;
      if (targetEvent.externalSource === 'VTOP' || targetEvent.externalSource === 'VIT_EVENTS') {
        const vtopRes = await registerOnExternalVtopEvent(request.currentUser!, targetEvent);
        vtopSyncMessage = vtopRes.message;
      }

      const registration = await prisma.$transaction(async (tx) => {
        const event = await tx.campusEvent.findUnique({ where: { id: eventId } });
        if (!event) throw Errors.notFound('Campus event');

        const existing = await tx.eventRegistration.findUnique({
          where: { eventId_userId: { eventId, userId } },
        });
        if (existing && existing.status === 'REGISTERED') {
          return { registration: existing, eventTitle: event.title, venue: event.venue };
        }

        const count = await tx.eventRegistration.count({
          where: { eventId, status: 'REGISTERED' },
        });
        if (count >= event.capacity) {
          throw Errors.conflict('This event has reached full seat capacity.');
        }

        const reg = await tx.eventRegistration.upsert({
          where: { eventId_userId: { eventId, userId } },
          update: { status: 'REGISTERED' },
          create: { eventId, userId, status: 'REGISTERED' },
        });

        return { registration: reg, eventTitle: event.title, venue: event.venue };
      });

      await dispatchNotification({
        userId,
        module: 'EVENTS',
        eventType: 'EVENT_REGISTERED',
        title: `Seat confirmed: ${registration.eventTitle}`,
        body: vtopSyncMessage
          ? `You are registered for ${registration.eventTitle} at ${registration.venue}. (${vtopSyncMessage})`
          : `You are registered for ${registration.eventTitle} at ${registration.venue}.`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Confirmation for an event you registered for',
        },
        payload: { eventId, vtopSynced: Boolean(vtopSyncMessage) },
      });

      reply.code(201);
      return { registration: registration.registration, vtopSyncMessage };
    },
  });

  // Meetups
  typed.route({
    method: 'GET',
    url: '/api/v1/events/meetups',
    schema: {
      tags: ['Events'],
      summary: 'Browse student meetups (movies, outings, hobbies, study)',
      security: [],
      querystring: z.object({
        category: z.enum(['MOVIE', 'OUTING', 'HOBBY', 'STUDY']).optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const meetups = await prisma.meetup.findMany({
        where: {
          meetupAt: { gte: new Date() },
          ...(request.query.category ? { category: request.query.category } : {}),
        },
        include: {
          creator: { select: { id: true, fullName: true } },
          _count: { select: { participants: true } },
        },
        orderBy: { meetupAt: 'asc' },
      });
      return { meetups };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/events/meetups',
    preHandler: [requireAuth],
    schema: {
      tags: ['Events'],
      summary: 'Create a student meetup',
      body: z.object({
        title: z.string().min(3).max(120),
        category: z.enum(['MOVIE', 'OUTING', 'HOBBY', 'STUDY']),
        location: z.string().min(2).max(140),
        meetupAt: z.string().datetime(),
        maxPeople: z.number().int().min(2).max(50).default(6),
        notes: z.string().max(400).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const meetup = await prisma.$transaction(async (tx) => {
        const created = await tx.meetup.create({
          data: {
            creatorId: request.currentUser!.id,
            title: request.body.title,
            category: request.body.category,
            location: request.body.location,
            meetupAt: new Date(request.body.meetupAt),
            maxPeople: request.body.maxPeople,
            notes: request.body.notes,
          },
        });
        await tx.meetupParticipant.create({
          data: { meetupId: created.id, userId: request.currentUser!.id },
        });
        return created;
      });
      reply.code(201);
      return { meetup };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/events/meetups/:id/join',
    preHandler: [requireAuth],
    schema: {
      tags: ['Events'],
      summary: 'Join an open student meetup',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const meetup = await prisma.meetup.findUnique({
        where: { id: request.params.id },
        include: { _count: { select: { participants: true } } },
      });
      if (!meetup) throw Errors.notFound('Meetup');
      if (meetup._count.participants >= meetup.maxPeople) {
        throw Errors.conflict('Meetup is already full.');
      }

      await prisma.meetupParticipant.upsert({
        where: {
          meetupId_userId: { meetupId: meetup.id, userId: request.currentUser!.id },
        },
        update: {},
        create: { meetupId: meetup.id, userId: request.currentUser!.id },
      });

      if (meetup.creatorId !== request.currentUser!.id) {
        await dispatchNotification({
          userId: meetup.creatorId,
          module: 'EVENTS',
          eventType: 'MEETUP_JOINED',
          title: `${request.currentUser!.fullName} joined "${meetup.title}"`,
          body: `Meetup at ${meetup.location}.`,
          requirementHint: {
            matchesRequirement: true,
            requirementReason: 'New participant joined your meetup',
          },
          payload: { meetupId: meetup.id },
        });
      }

      return { joined: true, meetupId: meetup.id };
    },
  });
}
