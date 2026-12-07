import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { detectFreeSlots } from './free-slots.js';

/**
 * Registers Module 4 (Academics: Multi-Faculty Notes, Study Groups, Timetable Free Slots) routes.
 */
export async function registerAcademicsRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/academics/courses',
    schema: {
      tags: ['Academics'],
      summary: 'List or search academic courses',
      security: [],
      querystring: z.object({ q: z.string().optional() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const q = request.query.q?.trim();
      const courses = await prisma.course.findMany({
        where: q
          ? {
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { title: { contains: q, mode: 'insensitive' } },
              ],
            }
          : undefined,
        orderBy: { code: 'asc' },
      });
      return { courses };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/academics/notes',
    schema: {
      tags: ['Academics'],
      summary: 'Browse multi-faculty shared notes for courses',
      security: [],
      querystring: z.object({
        courseCode: z.string().optional(),
        facultyName: z.string().optional(),
        q: z.string().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const notes = await prisma.sharedNote.findMany({
        where: {
          ...(request.query.courseCode
            ? { course: { code: request.query.courseCode.toUpperCase() } }
            : {}),
          ...(request.query.facultyName
            ? { facultyName: { contains: request.query.facultyName, mode: 'insensitive' } }
            : {}),
          ...(request.query.q
            ? { title: { contains: request.query.q, mode: 'insensitive' } }
            : {}),
        },
        include: {
          course: true,
          uploader: { select: { id: true, fullName: true } },
        },
        orderBy: [{ upvoteCount: 'desc' }, { createdAt: 'desc' }],
      });
      return { notes };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/academics/notes',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Upload shared notes tagged by course and faculty',
      body: z.object({
        courseCode: z.string().min(3),
        courseTitle: z.string().min(2).optional(),
        facultyName: z.string().min(2),
        title: z.string().min(3).max(160),
        moduleTag: z.string().max(40).optional(),
        fileUrl: z.string().url(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const code = request.body.courseCode.trim().toUpperCase();

      const course = await prisma.course.upsert({
        where: { code },
        update: {},
        create: { code, title: request.body.courseTitle ?? code, credits: 3 },
      });

      const note = await prisma.sharedNote.create({
        data: {
          uploaderId: request.currentUser!.id,
          courseId: course.id,
          facultyName: request.body.facultyName,
          title: request.body.title,
          moduleTag: request.body.moduleTag,
          fileUrl: request.body.fileUrl,
        },
        include: { course: true },
      });

      // Notify enrolled students of new notes in their course (Tier 1 requirement)
      const enrolledSlots = await prisma.timetableSlot.findMany({
        where: { courseId: course.id, userId: { not: request.currentUser!.id } },
        select: { userId: true },
        distinct: ['userId'],
      });

      await Promise.all(
        enrolledSlots.map((slot) =>
          dispatchNotification({
            userId: slot.userId,
            module: 'ACADEMICS',
            eventType: 'NOTE_UPLOADED',
            title: `New ${course.code} notes (${request.body.facultyName})`,
            body: `${request.currentUser!.fullName} shared "${request.body.title}".`,
            contextIds: { courseId: course.id },
            payload: { noteId: note.id, courseCode: course.code },
          })
        )
      );

      reply.code(201);
      return { note };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/academics/notes/:id/upvote',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Toggle upvote on a shared note',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const noteId = request.params.id;
      const userId = request.currentUser!.id;

      const note = await prisma.sharedNote.findUnique({ where: { id: noteId } });
      if (!note) throw Errors.notFound('Shared note');

      const result = await prisma.$transaction(async (tx) => {
        const existingVote = await tx.noteVote.findUnique({
          where: { noteId_userId: { noteId, userId } },
        });
        if (existingVote) {
          await tx.noteVote.delete({ where: { noteId_userId: { noteId, userId } } });
          const updated = await tx.sharedNote.update({
            where: { id: noteId },
            data: { upvoteCount: { decrement: 1 } },
          });
          return { upvoted: false, upvoteCount: updated.upvoteCount };
        }
        await tx.noteVote.create({ data: { noteId, userId } });
        const updated = await tx.sharedNote.update({
          where: { id: noteId },
          data: { upvoteCount: { increment: 1 } },
        });
        return { upvoted: true, upvoteCount: updated.upvoteCount };
      });

      return result;
    },
  });

  // Study Groups
  typed.route({
    method: 'GET',
    url: '/api/v1/academics/study-groups',
    schema: {
      tags: ['Academics'],
      summary: 'Find course-based study groups',
      security: [],
      querystring: z.object({ courseCode: z.string().optional() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const groups = await prisma.studyGroup.findMany({
        where: request.query.courseCode
          ? { course: { code: request.query.courseCode.toUpperCase() } }
          : undefined,
        include: {
          course: true,
          creator: { select: { id: true, fullName: true } },
          _count: { select: { members: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return { groups };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/academics/study-groups',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Create a course study group',
      body: z.object({
        courseCode: z.string().min(3),
        name: z.string().min(3).max(120),
        description: z.string().min(5).max(500),
        dayOfWeek: z.number().int().min(1).max(6).optional(),
        startMinute: z.number().int().min(360).max(1380).optional(),
        endMinute: z.number().int().min(360).max(1380).optional(),
        location: z.string().max(120).optional(),
        maxMembers: z.number().int().min(2).max(50).default(10),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const code = request.body.courseCode.trim().toUpperCase();
      const course = await prisma.course.findUnique({ where: { code } });
      if (!course) throw Errors.notFound(`Course ${code}`);

      const group = await prisma.$transaction(async (tx) => {
        const created = await tx.studyGroup.create({
          data: {
            courseId: course.id,
            creatorId: request.currentUser!.id,
            name: request.body.name,
            description: request.body.description,
            dayOfWeek: request.body.dayOfWeek,
            startMinute: request.body.startMinute,
            endMinute: request.body.endMinute,
            location: request.body.location,
            maxMembers: request.body.maxMembers,
          },
          include: { course: true },
        });
        await tx.studyGroupMember.create({
          data: { groupId: created.id, userId: request.currentUser!.id },
        });
        return created;
      });

      reply.code(201);
      return { group };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/academics/study-groups/:id/join',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Join a study group',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const group = await prisma.studyGroup.findUnique({
        where: { id: request.params.id },
        include: { _count: { select: { members: true } } },
      });
      if (!group) throw Errors.notFound('Study group');
      if (group._count.members >= group.maxMembers) {
        throw Errors.conflict('Study group has reached maximum capacity.');
      }

      await prisma.studyGroupMember.upsert({
        where: { groupId_userId: { groupId: group.id, userId: request.currentUser!.id } },
        update: {},
        create: { groupId: group.id, userId: request.currentUser!.id },
      });

      return { joined: true, groupId: group.id };
    },
  });

  // Timetable & Free-Slot Productivity Tool
  typed.route({
    method: 'GET',
    url: '/api/v1/academics/timetable/free-slots',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Detect free timetable windows and recommend matching study groups and campus spaces',
      querystring: z.object({
        dayOfWeek: z.coerce.number().int().min(1).max(6).optional(),
        minDurationMinutes: z.coerce.number().int().min(15).max(300).default(40),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const userId = request.currentUser!.id;

      const slots = await prisma.timetableSlot.findMany({
        where: {
          userId,
          ...(request.query.dayOfWeek !== undefined ? { dayOfWeek: request.query.dayOfWeek } : {}),
        },
        include: { course: true },
        orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
      });

      const days = request.query.dayOfWeek ? [request.query.dayOfWeek] : [1, 2, 3, 4, 5];
      const freeSlots = detectFreeSlots(slots, {
        days,
        minDurationMinutes: request.query.minDurationMinutes,
      });

      const enrolledCourseIds = Array.from(new Set(slots.map((s) => s.courseId)));
      const [matchingGroups, openFacilities] = await Promise.all([
        prisma.studyGroup.findMany({
          where: enrolledCourseIds.length > 0 ? { courseId: { in: enrolledCourseIds } } : undefined,
          include: { course: true },
          take: 10,
        }),
        prisma.campusFacility.findMany({
          where: { isAvailable: true, category: { in: ['LIBRARY', 'CAFE', 'SPORTS_COURT'] } },
          take: 6,
        }),
      ]);

      const recommendations = freeSlots.map((free) => {
        const overlappingGroups = matchingGroups.filter(
          (g) =>
            g.dayOfWeek === free.dayOfWeek &&
            g.startMinute !== null &&
            g.endMinute !== null &&
            g.startMinute >= free.startMinute &&
            g.endMinute <= free.endMinute
        );
        return {
          ...free,
          suggestedStudyGroups: overlappingGroups,
          suggestedFacilities: openFacilities.slice(0, 3),
        };
      });

      return {
        occupiedSlots: slots,
        freeSlots: recommendations,
      };
    },
  });
}
