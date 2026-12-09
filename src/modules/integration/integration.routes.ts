import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { buildPrivacyScopedAutofill, importVtopData } from './integration.service.js';
import {
  connectVtopAccount,
  getLiveVtopSession,
  syncVtopEventsForUser,
} from './vtop-live.service.js';
import {
  fillNsFormWithPlaywright,
  scanNsNoticeImage,
} from './ns-autofill.service.js';

/**
 * Registers Unified VTOP integration and privacy-scoped Form Autofill routes.
 */
export async function registerIntegrationRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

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
      summary: 'List own autofilled form submissions (privacy-scoped to current student)',
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const submissions = await prisma.formAutofillSubmission.findMany({
        where: { userId: request.currentUser!.id },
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
    handler: async (request) => {
      const user = request.currentUser!;
      return {
        connected: Boolean(user.vtopCookiesEncrypted || user.vtopPasswordEncrypted),
        hasActiveSession: Boolean(user.vtopCookiesEncrypted || getLiveVtopSession(user.id)),
        savedCredentials: Boolean(user.vtopUsername && user.vtopPasswordEncrypted),
        vtopUsername: user.vtopUsername ?? null,
        portal: user.vtopPortal ?? 'VTOP',
        lastSyncedAt: user.vtopSyncedAt?.toISOString() ?? null,
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/connect',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Authenticate with VTOP or VIT Events Portal, optionally save encrypted credentials, and sync live events',
      body: z
        .object({
          username: z.string().trim().min(2).max(120),
          password: z.string().max(200).optional().default(''),
          saveCredentials: z.boolean().default(false),
          portal: z.enum(['VTOP', 'EVENTS_PORTAL']).default('VTOP'),
          challengeId: z.string().uuid().optional(),
          captcha: z.string().trim().min(1).max(20).optional(),
        })
        .refine((val) => Boolean(val.challengeId) || val.password.length >= 1, {
          message: 'Password is required when initiating a VTOP connection.',
          path: ['password'],
        }),
    },
    handler: async (request) => {
      return await connectVtopAccount(request.currentUser!, request.body);
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/vtop/sync-events',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Refresh live events from VTOP using active session cookies or saved credentials',
    },
    handler: async (request) => {
      return await syncVtopEventsForUser(request.currentUser!);
    },
  });

  typed.route({
    method: 'DELETE',
    url: '/api/v1/integration/vtop/credentials',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Remove saved VTOP credentials and session cookies from this account',
    },
    handler: async (request) => {
      const prisma = getPrisma();
      await prisma.userProfile.update({
        where: { id: request.currentUser!.id },
        data: {
          vtopUsername: null,
          vtopPasswordEncrypted: null,
          vtopCookiesEncrypted: null,
        },
      });
      return { cleared: true };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/integration/ns/scan',
    preHandler: [requireAuth],
    schema: {
      tags: ['Integration'],
      summary: 'Scan a notice or poster photo and extract NS / Late-Hour form fields for preview',
      body: z.object({
        imageDataUrl: z.string().min(20),
      }),
    },
    handler: async (request) => {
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
      summary: 'Execute fast Playwright NS / Late-Hour form autofill and dispatch notification',
      body: z.object({
        school: z.string().trim().max(80).optional(),
        faculty: z.string().trim().min(2).max(120),
        venueType: z.enum(['ACADEMIC', 'LAB', 'AUDITORIUM', 'LIBRARY', 'OTHER']),
        venue: z.string().trim().max(120).optional(),
        workRelatedTo: z.string().trim().min(2).max(150),
        briefDetail: z.string().trim().min(2).max(500),
        fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        fromTime: z.string().regex(/^\d{2}:\d{2}$/),
        toTime: z.string().regex(/^\d{2}:\d{2}$/),
        targetUrl: z.string().url().optional(),
        submit: z.boolean().default(true),
      }),
    },
    handler: async (request) => {
      return await fillNsFormWithPlaywright(request.currentUser!, request.body);
    },
  });
}
