import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createOptionalAuth, createRequireAuth } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { readVtopConnection } from '../integration/vtop-student-sync.js';
import { isStoredNote, noteFileUrl, redirectToStoredNote, removeStoredNote, verifyNoteUpload } from './notes-storage.js';
import { registerTimetableRoutes } from './timetable.routes.js';

function upsertNoteCourse(
  prisma: ReturnType<typeof getPrisma>,
  rawCode: string,
  rawCourseTitle?: string
) {
  const code = rawCode.trim().toUpperCase();
  const cleanTitle = rawCourseTitle?.trim();
  const namedTitle = cleanTitle && cleanTitle.toUpperCase() !== code ? cleanTitle : undefined;
  return prisma.course.upsert({
    where: { code },
    update: namedTitle ? { title: namedTitle } : {},
    create: { code, title: namedTitle ?? code, credits: 3 },
  });
}

/**
 * Registers Module 4 (Academics: Multi-Faculty Notes, Study Groups, Timetable Free Slots) routes.
 */
export async function registerAcademicsRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const optionalAuth = createOptionalAuth();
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
    preHandler: [optionalAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Browse multi-faculty shared notes for courses',
      security: [],
      querystring: z.object({
        courseCode: z.string().trim().max(30).optional(),
        facultyName: z.string().trim().max(120).optional(),
        q: z.string().trim().max(160).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser?.id;
      reply.header('Cache-Control', 'private, no-store');
      const notes = await prisma.sharedNote.findMany({
        where: {
          ...(request.query.courseCode
            ? { course: { code: request.query.courseCode.toUpperCase() } }
            : {}),
          ...(request.query.facultyName
            ? { facultyName: { contains: request.query.facultyName, mode: 'insensitive' } }
            : {}),
          ...(request.query.q
            ? { OR: [
                { title: { contains: request.query.q, mode: 'insensitive' } },
                { moduleTag: { contains: request.query.q, mode: 'insensitive' } },
              ] }
            : {}),
        },
        include: {
          course: true,
          uploader: { select: { id: true, fullName: true } },
          votes: userId ? { where: { userId }, select: { userId: true }, take: 1 } : false,
        },
        orderBy: [{ createdAt: 'desc' }, { upvoteCount: 'desc' }],
      });
      return {
        notes: notes.map(({ votes, ...note }) => ({
          ...note, fileUrl: noteFileUrl(note), upvoted: Boolean(votes?.length),
        })),
      };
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
        courseCode: z.string().trim().min(3).max(30),
        courseTitle: z.string().trim().min(2).max(160).optional(),
        facultyName: z.string().trim().min(2).max(120),
        title: z.string().trim().min(3).max(160),
        moduleTag: z.string().trim().max(40).optional(),
        fileUrl: z.url({ protocol: /^https?$/ }).optional(),
        filePath: z.string().max(500).optional(),
      }).refine((body) => Boolean(body.fileUrl) !== Boolean(body.filePath), {
        message: 'Provide either a notes file or a link.',
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const user = request.currentUser!;
      const fileUrl = request.body.filePath
        ? await verifyNoteUpload(user.id, request.body.filePath)
        : request.body.fileUrl!;

      const course = await upsertNoteCourse(prisma, request.body.courseCode, request.body.courseTitle);

      const note = await prisma.sharedNote.create({
        data: {
          uploaderId: user.id,
          courseId: course.id,
          facultyName: request.body.facultyName,
          title: request.body.title,
          moduleTag: request.body.moduleTag,
          fileUrl,
        },
        include: {
          course: true,
          uploader: { select: { id: true, fullName: true } },
        },
      });

      // Flash new shared notes to all VITSY students (prioritizing enrolled courses cleanly).
      try {
        const [enrolledSlots, recipients] = await Promise.all([
          prisma.timetableSlot.findMany({
            where: { courseId: course.id, userId: { not: user.id } },
            select: { userId: true },
            distinct: ['userId'],
          }),
          prisma.userProfile.findMany({
            where: { id: { not: user.id } },
            select: { id: true, vtopCookiesEncrypted: true },
          }),
        ]);
        const enrolledSet = new Set(enrolledSlots.map((slot) => slot.userId));
        let failures = 0;
        for (let i = 0; i < recipients.length; i += 10) {
          const batch = recipients.slice(i, i + 10);
          const alerts = await Promise.allSettled(
            batch.map((recipient) => {
              const vtopSlots = readVtopConnection(recipient.vtopCookiesEncrypted)?.feeds?.timetable?.snapshot?.slots ?? [];
              const inVtopTimetable = vtopSlots.some(
                (slot) => slot.courseCode?.trim().toUpperCase() === course.code
              );
              const enrolled = enrolledSet.has(recipient.id) || inVtopTimetable;
              return dispatchNotification({
                userId: recipient.id,
                module: 'ACADEMICS',
                eventType: 'NOTE_UPLOADED',
                title: `New ${course.code} notes (${note.facultyName})`,
                body: `${user.fullName} shared "${note.title}".`,
                contextIds: { courseId: course.id },
                requirementHint: {
                  matchesRequirement: true,
                  requirementReason: enrolled
                    ? 'Matches a course in your active VTOP timetable'
                    : 'Shared notes broadcast to VIT students',
                },
                payload: { noteId: note.id, courseCode: course.code },
              });
            })
          );
          failures += alerts.filter((result) => result.status === 'rejected').length;
        }
        if (failures) request.log.warn({ noteId: note.id, failures }, 'Some note alerts could not be sent');
      } catch (error) {
        request.log.error({ err: error, noteId: note.id }, 'Could not broadcast note upload alerts');
      }

      reply.code(201);
      return { note: { ...note, fileUrl: noteFileUrl(note), upvoted: false } };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/academics/notes/:id/file',
    schema: {
      tags: ['Academics'],
      summary: 'Open a shared notes file',
      security: [],
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const note = await getPrisma().sharedNote.findUnique({
        where: { id: request.params.id },
        select: { fileUrl: true },
      });
      if (!note || !isStoredNote(note.fileUrl)) throw Errors.notFound('Shared note file');
      reply.header('Cache-Control', 'no-store');
      return reply.redirect(await redirectToStoredNote(note.fileUrl));
    },
  });

  typed.route({
    method: 'PATCH',
    url: '/api/v1/academics/notes/:id',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Update note metadata and course name for a note uploaded by the current student',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        courseCode: z.string().trim().min(3).max(30).optional(),
        courseTitle: z.string().trim().max(160).optional(),
        facultyName: z.string().trim().min(2).max(120).optional(),
        title: z.string().trim().min(3).max(160).optional(),
        moduleTag: z.string().trim().max(40).nullable().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const user = request.currentUser!;
      const existing = await prisma.sharedNote.findUnique({
        where: { id: request.params.id },
        include: { course: true },
      });
      if (!existing) throw Errors.notFound('Shared note');
      if (existing.uploaderId !== user.id) {
        throw Errors.forbidden('Only the student who posted this note can edit it.');
      }

      const nextCourseCode = request.body.courseCode?.trim().toUpperCase() ?? existing.course.code;
      const shouldUpsertCourse =
        request.body.courseCode !== undefined || request.body.courseTitle !== undefined;
      const course = shouldUpsertCourse
        ? await upsertNoteCourse(prisma, nextCourseCode, request.body.courseTitle)
        : existing.course;

      const updated = await prisma.sharedNote.update({
        where: { id: existing.id },
        data: {
          courseId: course.id,
          ...(request.body.title !== undefined ? { title: request.body.title } : {}),
          ...(request.body.facultyName !== undefined ? { facultyName: request.body.facultyName } : {}),
          ...(request.body.moduleTag !== undefined ? { moduleTag: request.body.moduleTag } : {}),
        },
        include: {
          course: true,
          uploader: { select: { id: true, fullName: true } },
          votes: { where: { userId: user.id }, select: { userId: true }, take: 1 },
        },
      });
      const { votes, ...rest } = updated;
      return { note: { ...rest, fileUrl: noteFileUrl(rest), upvoted: Boolean(votes.length) } };
    },
  });

  typed.route({
    method: 'DELETE',
    url: '/api/v1/academics/notes/:id',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Delete a shared note uploaded by the current student',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const existing = await prisma.sharedNote.findUnique({
        where: { id: request.params.id },
        select: { id: true, uploaderId: true, fileUrl: true },
      });
      if (!existing) throw Errors.notFound('Shared note');
      if (existing.uploaderId !== request.currentUser!.id) {
        throw Errors.forbidden('Only the student who posted this note can delete it.');
      }
      await prisma.sharedNote.delete({ where: { id: existing.id } });
      await removeStoredNote(existing.fileUrl);
      return { deleted: true, id: existing.id };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/academics/notes/:id/upvote',
    preHandler: [requireAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Set or toggle the current student’s upvote on a shared note',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ upvoted: z.boolean().optional() }).nullish(),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const noteId = request.params.id;
      const userId = request.currentUser!.id;

      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM shared_notes WHERE id = ${noteId}::uuid FOR UPDATE`;
        const note = await tx.sharedNote.findUnique({ where: { id: noteId } });
        if (!note) throw Errors.notFound('Shared note');
        const existingVote = await tx.noteVote.findUnique({
          where: { noteId_userId: { noteId, userId } },
        });
        const upvoted = request.body?.upvoted ?? !existingVote;
        if (upvoted === Boolean(existingVote)) return { upvoted, upvoteCount: note.upvoteCount };

        if (upvoted) await tx.noteVote.create({ data: { noteId, userId } });
        else await tx.noteVote.delete({ where: { noteId_userId: { noteId, userId } } });
        const updated = await tx.sharedNote.update({
          where: { id: noteId },
          data: { upvoteCount: upvoted ? { increment: 1 } : { decrement: 1 } },
        });
        return { upvoted, upvoteCount: updated.upvoteCount };
      }, { isolationLevel: 'ReadCommitted' });

      return result;
    },
  });

  // Study Groups
  typed.route({
    method: 'GET',
    url: '/api/v1/academics/study-groups',
    preHandler: [optionalAuth],
    schema: {
      tags: ['Academics'],
      summary: 'Find course-based study groups',
      security: [],
      querystring: z.object({ courseCode: z.string().trim().max(30).optional() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const userId = request.currentUser?.id;
      reply.header('Cache-Control', 'private, no-store');
      const groups = await prisma.studyGroup.findMany({
        where: request.query.courseCode
          ? { course: { code: request.query.courseCode.toUpperCase() } }
          : undefined,
        include: {
          course: true,
          creator: { select: { id: true, fullName: true } },
          _count: { select: { members: true } },
          members: userId ? { where: { userId }, select: { userId: true }, take: 1 } : false,
        },
        orderBy: { createdAt: 'desc' },
      });
      return {
        groups: groups.map(({ members, ...group }) => ({ ...group, hasJoined: Boolean(members?.length) })),
      };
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
        courseCode: z.string().trim().min(3).max(30),
        courseTitle: z.string().trim().min(2).max(160).optional(),
        name: z.string().trim().min(3).max(120),
        description: z.string().trim().min(5).max(500),
        dayOfWeek: z.number().int().min(1).max(6).optional(),
        startMinute: z.number().int().min(360).max(1380).optional(),
        endMinute: z.number().int().min(360).max(1380).optional(),
        location: z.string().trim().max(120).optional(),
        maxMembers: z.number().int().min(2).max(50).default(10),
      }).refine(({ dayOfWeek, startMinute, endMinute }) => {
        if (dayOfWeek === undefined && startMinute === undefined && endMinute === undefined) return true;
        return dayOfWeek !== undefined && startMinute !== undefined && endMinute !== undefined && endMinute > startMinute;
      }, {
        path: ['endMinute'],
        message: 'Choose a day and an end time after the start time, or leave the schedule blank.',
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
      const { id: groupId } = request.params;
      const userId = request.currentUser!.id;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM study_groups WHERE id = ${groupId}::uuid FOR UPDATE`;
        const group = await tx.studyGroup.findUnique({
          where: { id: groupId },
          include: { _count: { select: { members: true } } },
        });
        if (!group) throw Errors.notFound('Study group');
        const existing = await tx.studyGroupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
        if (existing) return;
        if (group._count.members >= group.maxMembers) {
          throw Errors.conflict('Study group has reached maximum capacity.');
        }
        await tx.studyGroupMember.create({ data: { groupId, userId } });
      }, { isolationLevel: 'ReadCommitted' });

      return { joined: true, groupId };
    },
  });

  registerTimetableRoutes(app, requireAuth);
}
