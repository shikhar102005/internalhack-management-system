import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { buildPrivacyScopedAutofill, importVtopData } from './integration.service.js';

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
}
