import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { detectFreeSlots } from './free-slots.js';
import { parseTimeToMinutes } from '../integration/vtop-parser.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).transform(parseTimeToMinutes);
const timetableEntry = z.object({
  courseCode: z.string().trim().min(3).max(30).transform((value) => value.toUpperCase()),
  courseTitle: z.string().trim().min(2).max(160),
  slotCode: z.string().trim().min(1).max(30).default('CLASS'),
  dayOfWeek: z.number().int().min(1).max(6),
  startTime: time,
  endTime: time,
  roomCode: z.string().trim().max(80).optional(),
  facultyName: z.string().trim().max(120).optional(),
}).refine((entry) => entry.endTime > entry.startTime, {
  path: ['endTime'], message: 'End time must be after the start time.',
});

export function registerTimetableRoutes(app: FastifyInstance, requireAuth: preHandlerAsyncHookHandler) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'PUT',
    url: '/api/v1/academics/timetable',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Replace the signed-in student’s timetable with a validated schedule',
      body: z.object({ slots: z.array(timetableEntry).min(1).max(160) }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const userId = request.currentUser!.id;
      const { slots } = request.body;
      const uniqueSlots = new Set(slots.map((slot) =>
        `${slot.courseCode}:${slot.dayOfWeek}:${slot.startTime}:${slot.endTime}`));
      if (uniqueSlots.size !== slots.length) throw Errors.badRequest('Remove duplicate classes before saving.');

      const titles = new Map(slots.map(({ courseCode, courseTitle }) => [courseCode, courseTitle]));
      await prisma.$transaction(async (tx) => {
        // Keep simultaneous edits to the same student's schedule from interleaving.
        await tx.$queryRaw`SELECT id FROM user_profiles WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
        const courseIds = new Map<string, string>();
        for (const code of [...titles.keys()].sort()) {
          const course = await tx.course.upsert({
            where: { code },
            update: {},
            create: { code, title: titles.get(code)! },
            select: { id: true },
          });
          courseIds.set(code, course.id);
        }
        await tx.timetableSlot.deleteMany({ where: { userId } });
        await tx.timetableSlot.createMany({
          data: slots.map((slot) => ({
            userId,
            courseId: courseIds.get(slot.courseCode)!,
            slotCode: slot.slotCode,
            dayOfWeek: slot.dayOfWeek,
            startMinute: slot.startTime,
            endMinute: slot.endTime,
            roomCode: slot.roomCode || null,
            facultyName: slot.facultyName || null,
          })),
        });
      }, { isolationLevel: 'ReadCommitted' });
      return { slotsSaved: slots.length };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/academics/timetable/free-slots',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Detect free timetable windows and recommend study groups and campus spaces',
      querystring: z.object({
        dayOfWeek: z.coerce.number().int().min(1).max(6).optional(),
        minDurationMinutes: z.coerce.number().int().min(15).max(300).default(40),
        includeSaturday: z.enum(['true', 'false']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser!.id;
      const { dayOfWeek, includeSaturday, minDurationMinutes } = request.query;
      reply.header('Cache-Control', 'private, no-store');
      const slots = await prisma.timetableSlot.findMany({
        where: { userId },
        include: { course: true },
        orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
      });
      if (!slots.length) return { hasTimetable: false, occupiedSlots: [], freeSlots: [] };

      const occupiedSlots = dayOfWeek ? slots.filter((slot) => slot.dayOfWeek === dayOfWeek) : slots;
      const days = dayOfWeek ? [dayOfWeek] : includeSaturday === 'true' ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
      const freeSlots = detectFreeSlots(occupiedSlots, { days, minDurationMinutes });
      if (!freeSlots.length) return { hasTimetable: true, occupiedSlots, freeSlots: [] };

      const enrolledCourseIds = [...new Set(slots.map((slot) => slot.courseId))];
      const [matchingGroups, openFacilities] = await Promise.all([
        prisma.studyGroup.findMany({
          where: {
            courseId: { in: enrolledCourseIds },
            dayOfWeek: { in: days },
            startMinute: { not: null },
            endMinute: { not: null },
          },
          include: { course: true, _count: { select: { members: true } } },
          orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }, { name: 'asc' }],
        }),
        prisma.campusFacility.findMany({
          where: { isAvailable: true, category: { in: ['LIBRARY', 'CAFE', 'SPORTS_COURT'] } },
          orderBy: { name: 'asc' },
          take: 3,
        }),
      ]);

      return {
        hasTimetable: true,
        occupiedSlots,
        freeSlots: freeSlots.map((window) => ({
          ...window,
          suggestedStudyGroups: matchingGroups.filter((group) =>
            group.dayOfWeek === window.dayOfWeek &&
            group.startMinute !== null && group.endMinute !== null &&
            group.startMinute >= window.startMinute && group.endMinute <= window.endMinute &&
            group.endMinute > group.startMinute &&
            (!group._count || group._count.members < group.maxMembers)
          ).slice(0, 3),
          suggestedFacilities: openFacilities,
        })),
      };
    },
  });
}
