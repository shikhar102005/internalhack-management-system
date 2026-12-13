import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { defaultNsVenueType, nsAcademicBlocks, nsVenueTypes, type NsVenueType } from '../../../shared/ns-options.js';
import { getPrisma } from '../../lib/prisma.js';
import { AppError, Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { buildPrivacyScopedAutofill, importVtopData } from './integration.service.js';
import {
  clearLiveVtopSession,
  clearPendingVtopChallenges,
  connectVtopAccount,
  getLiveVtopSession,
  getVtopAcademicCalendar,
  registerDirectVtopEventForUser,
  startVtopSessionCleanup,
  syncVtopEventsForUser,
  syncVtopAcademicCalendar,
} from './vtop-live.service.js';
import { getVtopFeeds, readVtopConnection, vtopTimetableImport } from './vtop-student-sync.js';
import {
  fillNsFormWithPlaywright,
  legacyNsVenueTypes,
  maxNsImageBytes,
  scanNsNoticeImage,
} from './ns-autofill.service.js';

/**
 * Registers Unified VTOP integration and privacy-scoped Form Autofill routes.
 */
export async function registerIntegrationRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const vtopOperations = new Set<string>();
  const stopVtopSessions = startVtopSessionCleanup();
  app.addHook('onClose', stopVtopSessions);

  async function withVtopOperation<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    if (vtopOperations.has(userId)) throw Errors.conflict('A VTOP request is already running. Try again when it finishes.');
    if (vtopOperations.size >= 4) throw Errors.serviceUnavailable('VTOP is busy. Try again in a moment.');
    vtopOperations.add(userId);
    try {
      return await operation();
    } finally {
      vtopOperations.delete(userId);
    }
  }

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/import',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Import VTOP timetable and profile data from JSON, exported HTML, or demo snapshot',
      body: z.object({
        mode: z.enum(['JSON', 'HTML', 'DEMO']),
        html: z.string().optional(),
        profile: z
          .object({
            regNo: z.string().optional(),
            fullName: z.string().optional(),
            branch: z.string().optional(),
            semester: z.number().int().min(1).max(12).optional(),
            hostelBlock: z.string().optional(),
            roomNumber: z.string().optional(),
            extraAutofill: z.record(z.string(), z.unknown()).optional(),
          })
          .optional(),
        slots: z
          .array(
            z.object({
              courseCode: z.string().min(3),
              courseTitle: z.string().min(2),
              credits: z.number().int().min(1).max(10).optional(),
              slotCode: z.string().min(1),
              dayOfWeek: z.number().int().min(1).max(6),
              startTime: z.string().regex(/^\d{1,2}:\d{2}$/),
              endTime: z.string().regex(/^\d{1,2}:\d{2}$/),
              roomCode: z.string().optional(),
              facultyName: z.string().optional(),
            })
          )
          .optional(),
      }),
    },
    handler: async (request) => {
      const result = await importVtopData(request.currentUser!, request.body);
      return { synced: true, ...result };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/integration/forms/templates',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'List available campus/NS form templates supporting autofill',
    },
    handler: async () => {
      const prisma = getPrisma();
      const templates = await prisma.formTemplate.findMany({
        orderBy: { createdAt: 'asc' },
      });
      return { templates };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/forms/autofill',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Generate a pre-filled form draft using strictly the authenticated student profile',
      body: z.object({
        templateCode: z.string().min(2),
        overrides: z.record(z.string(), z.unknown()).optional(),
        submit: z.boolean().default(false),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const template = await prisma.formTemplate.findUnique({
        where: { code: request.body.templateCode },
      });
      if (!template) {
        throw Errors.notFound('Form template');
      }

      const schemaObj = template.schemaJson as { requiredFields?: string[] };
      const requiredFields = Array.isArray(schemaObj?.requiredFields)
        ? schemaObj.requiredFields
        : [];

      const filledData = buildPrivacyScopedAutofill(
        request.currentUser!,
        requiredFields,
        request.body.overrides ?? {}
      );

      const submission = await prisma.formAutofillSubmission.create({
        data: {
          templateId: template.id,
          userId: request.currentUser!.id,
          filledData: filledData as object,
          status: request.body.submit ? 'SUBMITTED' : 'DRAFT',
        },
        include: { template: true },
      });

      reply.code(201);
      return { submission };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/integration/forms/submissions',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'List recent autofilled form submissions for the signed-in student',
      querystring: z.object({ templateCode: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const submissions = await prisma.formAutofillSubmission.findMany({
        where: { userId: request.currentUser!.id, template: request.query.templateCode ? { code: request.query.templateCode } : undefined },
        take: request.query.limit,
        include: { template: true },
        orderBy: { createdAt: 'desc' },
      });
      return { submissions };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/integration/vtop/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Check whether the user has connected VTOP or saved encrypted VTOP credentials',
    },
    handler: async (request, reply) => {
      const user = request.currentUser!;
      reply.header('Cache-Control', 'private, no-store');
      const hasActiveSession = Boolean(readVtopConnection(user.vtopCookiesEncrypted)?.cookies.length ||
        getLiveVtopSession(user.id, { touch: false }));
      return {
        connected: hasActiveSession || Boolean(user.vtopPasswordEncrypted),
        hasActiveSession,
        savedCredentials: Boolean(user.vtopUsername && user.vtopPasswordEncrypted),
        vtopUsername: user.vtopUsername ?? null,
        portal: user.vtopPortal ?? 'VTOP',
        lastSyncedAt: user.vtopSyncedAt?.toISOString() ?? null,
      };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/integration/vtop/feeds',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Read the signed-in student’s last VTOP events and timetable sync',
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      const imported = await getPrisma().vtopTimetableImport.findUnique({
        where: { userId: user.id },
        select: { snapshot: true },
      });
      return getVtopFeeds(user, imported?.snapshot);
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/timetable/import',
    preHandler: [requireAuth],
    bodyLimit: 96 * 1024,
    schema: {
      tags: ['Integration'],
      summary: 'Save selected timetable data to the signed-in VITSY account',
      body: vtopTimetableImport,
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const snapshot = { ...request.body, source: 'VTOP', version: 1, capturedAt: new Date().toISOString() };
      const userId = request.currentUser!.id;
      await getPrisma().vtopTimetableImport.upsert({
        where: { userId },
        create: { userId, snapshot },
        update: { snapshot },
        select: { userId: true },
      });
      return { imported: true, slotsImported: snapshot.slots.length };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/integration/vtop/calendar',
    preHandler: [requireAuth],
    schema: { tags: ['Integration'], summary: 'Read the student’s cached VTOP academic calendar' },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return getVtopAcademicCalendar(request.currentUser!);
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/calendar/sync',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'], summary: 'Fetch the VTOP academic calendar once for the signed-in student',
      body: z.object({ groupId: z.string().trim().min(1).max(120).optional() }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      return await withVtopOperation(user.id, () => syncVtopAcademicCalendar(user, request.body.groupId));
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/connect',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Connect VTOP and sync events and timetable, or connect VIT Events Portal for events only',
      body: z
        .object({
          username: z.string().trim().min(2).max(120).optional(),
          password: z.string().max(200).optional().default(''),
          saveCredentials: z.boolean().default(false),
          portal: z.enum(['VTOP', 'EVENTS_PORTAL']).optional(),
          challengeId: z.string().uuid().optional(),
          captcha: z.string().trim().min(1).max(20).optional(),
        })
        .refine(value => Boolean(value.challengeId) === Boolean(value.captcha), {
          message: 'Enter the verification code for the active VTOP challenge.',
          path: ['captcha'],
        })
        .refine(value => Boolean(value.challengeId || value.username), {
          message: 'Enter your VTOP username to start sign-in.',
          path: ['username'],
        }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      const step = request.body.challengeId ? 'verification' : 'connect';
      try {
        const result = await withVtopOperation(user.id, () => connectVtopAccount(user, request.body));
        request.log.info({ step, outcome: result.status, portal: result.portal }, 'VTOP sign-in result');
        return result;
      } catch (error) {
        if (error instanceof AppError && error.code.startsWith('VTOP_')) {
          request.log.warn({ code: error.code, step }, 'VTOP sign-in needs attention');
        }
        throw error;
      }
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/sync-events',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Refresh the connected portal’s events (and optionally timetable manually)',
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      const bodySchema = z
        .object({
          syncTimetable: z.boolean().optional(),
          syncEvents: z.boolean().optional(),
        })
        .optional();
      const options = bodySchema.parse(request.body) ?? {};
      return await withVtopOperation(user.id, () => syncVtopEventsForUser(user, options));
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/events/register',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Directly register for a synced VTOP event using the student’s live VTOP session',
      body: z.object({
        eventId: z.string().trim().min(1).max(200),
        title: z.string().trim().min(1).max(240),
      }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      return await withVtopOperation(user.id, () => registerDirectVtopEventForUser(user, request.body));
    },
  });

  typed.route({
    method: 'DELETE',
    url: '/api/v1/integration/vtop/credentials',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Disconnect VTOP and remove saved session, credentials and portal snapshots for this account',
    },
    handler: async (request) => {
      const userId = request.currentUser!.id;
      return await withVtopOperation(userId, async () => {
        await getPrisma().userProfile.update({
          where: { id: userId },
          data: { vtopUsername: null, vtopPasswordEncrypted: null, vtopCookiesEncrypted: null },
        });
        clearLiveVtopSession(userId);
        clearPendingVtopChallenges(userId);
        return { cleared: true };
      });
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/ns/scan',
    bodyLimit: Math.ceil(maxNsImageBytes / 3) * 4 + 256,
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Scan a notice or poster photo and extract NS / Late-Hour form fields for preview',
      body: z.object({
        imageDataUrl: z.string().min(20),
      }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const preview = await scanNsNoticeImage(request.body.imageDataUrl);
      return { preview };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/ns/fill',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Send a reviewed late-hour application to VTOP',
      body: z.object({
        requestId: z.uuid().optional(),
        school: z.string().trim().max(80).optional(),
        faculty: z.string().trim().min(2).max(120),
        venueType: z.enum([...(Object.keys(nsVenueTypes) as NsVenueType[]), ...legacyNsVenueTypes]).default(defaultNsVenueType),
        academicBlock: z.enum(nsAcademicBlocks).optional(),
        venue: z.string().trim().min(1).max(120).optional(),
        workRelatedTo: z.string().trim().min(2).max(150),
        briefDetail: z.string().trim().min(2).max(500),
        fromDate: z.iso.date(),
        toDate: z.iso.date(),
        fromTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        toTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        targetUrl: z.literal('https://vtop.vit.ac.in/vtop/content').optional(),
        submit: z.boolean().default(true),
      }).refine(({ fromDate, fromTime, toDate, toTime }) => `${toDate}T${toTime}` > `${fromDate}T${fromTime}`, {
        message: 'The end date and time must be after the start.', path: ['toTime'],
      }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = request.currentUser!;
      return await withVtopOperation(user.id, () => fillNsFormWithPlaywright(user, request.body));
    },
  });
}
