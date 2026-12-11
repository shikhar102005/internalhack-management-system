import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createOptionalAuth, createRequireAuth, requireRole } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { registerOnExternalVtopEvent } from '../integration/vtop-live.service.js';

/**
 * Registers Module 6 (Events, Clubs & Student Meetups) routes.
 */
export async function registerEventsRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const optionalAuth = createOptionalAuth();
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
    preHandler: [optionalAuth],
    schema: {
      tags: ['Events'],
      summary: 'List campus events with capacity, seat availability, and registration links',
      security: [],
      querystring: z.object({
        upcomingOnly: z
          .enum(['true', 'false'])
          .optional()
          .transform((v) => v !== 'false'),
        registeredOnly: z.enum(['true', 'false']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser?.id;
      if (request.query.registeredOnly === 'true' && !userId) throw Errors.unauthorized();
      reply.header('Cache-Control', 'private, no-store');
      const events = await prisma.campusEvent.findMany({
        where: {
          OR: [{ externalSource: null }, { externalSource: { not: 'VTOP' } }],
          ...(request.query.upcomingOnly ? { endsAt: { gte: new Date() } } : {}),
          ...(request.query.registeredOnly === 'true' ? { registrations: { some: { userId, status: 'REGISTERED' } } } : {}),
        },
        include: {
          club: { select: { id: true, name: true, category: true } },
          building: { select: { id: true, code: true, name: true } },
          _count: {
            select: { registrations: { where: { status: 'REGISTERED' } } },
          },
          registrations: userId
            ? { where: { userId, status: 'REGISTERED' }, select: { id: true }, take: 1 }
            : false,
        },
        orderBy: { startsAt: 'asc' },
      });

      return {
        events: events.map(({ registrations, ...ev }) => ({
          ...ev,
          registeredCount: ev._count.registrations,
          seatsRemaining: Math.max(0, ev.capacity - ev._count.registrations),
          isRegistered: Boolean(registrations?.length),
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
        registrationUrl: z.url({ protocol: /^https?$/ }).optional(),
        isInternalRegistration: z.boolean().default(true),
      })
        .refine((event) => Date.parse(event.endsAt) > Date.parse(event.startsAt), {
          path: ['endsAt'], message: 'End time must be after the start time',
        })
        .refine((event) => Date.parse(event.endsAt) > Date.now(), {
          path: ['endsAt'], message: 'End time must be in the future',
        })
        .refine((event) => event.isInternalRegistration || Boolean(event.registrationUrl), {
          path: ['registrationUrl'], message: 'External registration requires a registration link',
        }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      if (request.body.clubId && request.currentUser!.role === 'CLUB_ADMIN') {
        const club = await prisma.club.findUnique({ where: { id: request.body.clubId } });
        if (!club) throw Errors.notFound('Campus club');
        if (club.adminUserId !== request.currentUser!.id) {
          throw Errors.forbidden('You can publish events only for clubs you manage.');
        }
      }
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
      if (targetEvent.externalSource === 'VTOP') {
        throw Errors.conflict('Open VTOP and use Events → Event Registration to manage this event.');
      }

      let vtopSyncMessage: string | undefined;
      if (targetEvent.externalSource === 'VIT_EVENTS') {
        const vtopRes = await registerOnExternalVtopEvent(request.currentUser!, targetEvent);
        vtopSyncMessage = vtopRes.message;
      }

      const registration = await prisma.$transaction(async (tx) => {
        // Serialize seat changes for the same event before reading its registrations.
        await tx.$queryRaw`SELECT id FROM campus_events WHERE id = ${eventId}::uuid FOR UPDATE`;
        const event = await tx.campusEvent.findUnique({ where: { id: eventId } });
        if (!event) throw Errors.notFound('Campus event');

        const existing = await tx.eventRegistration.findUnique({
          where: { eventId_userId: { eventId, userId } },
        });
        if (existing && existing.status === 'REGISTERED') {
          return { registration: existing, event, created: false };
        }
        if (!event.isInternalRegistration) {
          throw Errors.conflict('Use the event’s external registration link.');
        }
        if (event.endsAt <= new Date()) throw Errors.conflict('This event has ended.');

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

        return { registration: reg, event, created: true };
      }, { isolationLevel: 'ReadCommitted' });

      if (registration.created) {
        const { title, venue } = registration.event;
        await dispatchNotification({
          userId,
          module: 'EVENTS',
          eventType: 'EVENT_REGISTERED',
          title: `Seat confirmed: ${title}`,
          body: vtopSyncMessage
            ? `You are registered for ${title} at ${venue}. (${vtopSyncMessage})`
            : `You are registered for ${title} at ${venue}.`,
          requirementHint: {
            matchesRequirement: true,
            requirementReason: 'Confirmation for an event you registered for',
          },
          payload: { eventId, vtopSynced: Boolean(vtopSyncMessage) },
        }).catch((error: unknown) => request.log.error({ err: error, eventId }, 'Could not send seat confirmation'));
      }

      reply.code(201);
      return { registration: registration.registration, vtopSyncMessage };
    },
  });

  // Meetups
  typed.route({
    method: 'GET',
    url: '/api/v1/events/meetups',
    preHandler: [optionalAuth],
    schema: {
      tags: ['Events'],
      summary: 'Browse student meetups (movies, outings, hobbies, study)',
      security: [],
      querystring: z.object({
        category: z.enum(['MOVIE', 'OUTING', 'HOBBY', 'STUDY']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser?.id;
      reply.header('Cache-Control', 'private, no-store');
      const meetups = await prisma.meetup.findMany({
        where: {
          meetupAt: { gte: new Date() },
          ...(request.query.category ? { category: request.query.category } : {}),
        },
        include: {
          creator: { select: { id: true, fullName: true } },
          _count: { select: { participants: true } },
          participants: userId ? { where: { userId }, select: { userId: true }, take: 1 } : false,
        },
        orderBy: { meetupAt: 'asc' },
      });
      return {
        meetups: meetups.map(({ participants, ...meetup }) => ({
          ...meetup,
          hasJoined: Boolean(participants?.length),
        })),
      };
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
      const meetupAt = new Date(request.body.meetupAt);
      if (meetupAt <= new Date()) throw Errors.badRequest('Choose a future time for the meetup.');
      const meetup = await prisma.$transaction(async (tx) => {
        const created = await tx.meetup.create({
          data: {
            creatorId: request.currentUser!.id,
            title: request.body.title,
            category: request.body.category,
            location: request.body.location,
            meetupAt,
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
      const { id: meetupId } = request.params;
      const user = request.currentUser!;
      const { meetup, joined } = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM meetups WHERE id = ${meetupId}::uuid FOR UPDATE`;
        const meetup = await tx.meetup.findUnique({
          where: { id: meetupId },
          include: { _count: { select: { participants: true } } },
        });
        if (!meetup) throw Errors.notFound('Meetup');
        const existing = await tx.meetupParticipant.findUnique({
          where: { meetupId_userId: { meetupId, userId: user.id } },
        });
        if (existing) return { meetup, joined: false };
        if (meetup.meetupAt <= new Date()) throw Errors.conflict('This meetup has already started.');
        if (meetup._count.participants >= meetup.maxPeople) {
          throw Errors.conflict('Meetup is already full.');
        }

        await tx.meetupParticipant.create({ data: { meetupId, userId: user.id } });
        return { meetup, joined: true };
      }, { isolationLevel: 'ReadCommitted' });

      if (joined && meetup.creatorId !== user.id) {
        await dispatchNotification({
          userId: meetup.creatorId,
          module: 'EVENTS',
          eventType: 'MEETUP_JOINED',
          title: `${user.fullName} joined "${meetup.title}"`,
          body: `Meetup at ${meetup.location}.`,
          requirementHint: {
            matchesRequirement: true,
            requirementReason: 'New participant joined your meetup',
          },
          payload: { meetupId: meetup.id },
        }).catch((error: unknown) => request.log.error({ err: error, meetupId }, 'Could not notify meetup host'));
      }

      return { joined: true, meetupId: meetup.id };
    },
  });
}
