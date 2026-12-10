import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import { Errors } from '../../lib/errors.js';
import { createOptionalAuth, createRequireAuth } from '../../plugins/auth.js';
import { registerCollaboratorRoutes } from './collaborators.routes.js';
import { registerMarketplaceRoutes } from './marketplace.routes.js';
import { contactLostFoundReporter, contactMatchedReporter, createLostFoundReport, resolveLostFoundReport, updateLostFoundMatchStatus } from './utilities.service.js';

const lostFoundPath = '/api/v1/utilities/lost-found';

export async function registerUtilitiesRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const optionalAuth = createOptionalAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: lostFoundPath,
    preHandler: [optionalAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Search and filter lost & found reports',
      security: [],
      querystring: z.object({
        kind: z.enum(['LOST', 'FOUND']).optional(),
        status: z.enum(['OPEN', 'MATCHED', 'RESOLVED']).optional(),
        category: z.string().trim().max(50).optional(),
        q: z.string().trim().max(120).optional(),
        mine: z.enum(['true', 'false']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const { kind, status, category, q, mine } = request.query;
      const userId = request.currentUser?.id;
      if (mine === 'true' && !userId) throw Errors.unauthorized();
      reply.header('Cache-Control', 'private, no-store');
      const items = await getPrisma().lostFoundItem.findMany({
        where: {
          reporterId: mine === 'true' ? userId : undefined,
          kind,
          status,
          category: category?.toUpperCase(),
          OR: q ? [
            { title: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
            { locationNote: { contains: q, mode: 'insensitive' } },
          ] : undefined,
        },
        include: {
          building: { select: { id: true, code: true, name: true } },
          reporter: { select: { id: true, fullName: true } },
          _count: {
            select: {
              lostMatches: { where: { status: 'PENDING' } },
              foundMatches: { where: { status: 'PENDING' } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return {
        items: items.map(({ _count, ...item }) => ({
          ...item, ...(item.reporterId === userId ? { pendingMatches: _count.lostMatches + _count.foundMatches } : {}),
        })),
      };
    },
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath,
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Post a lost or found item and alert both reporters when a possible match is found',
      body: z.object({
        kind: z.enum(['LOST', 'FOUND']),
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().min(5).max(800),
        category: z.string().trim().min(2).max(50),
        buildingId: z.string().uuid().optional(),
        locationNote: z.string().trim().max(200).optional(),
        imageUrl: z.url({ protocol: /^https?$/ }).optional(),
        occurredAt: z.string().datetime().optional(),
      }),
    },
    handler: async (request, reply) => {
      const { occurredAt, ...report } = request.body;
      const result = await createLostFoundReport({
        ...report,
        reporterId: request.currentUser!.id,
        occurredAt: occurredAt ? new Date(occurredAt) : undefined,
      });
      reply.code(201);
      return result;
    },
  });

  typed.route({
    method: 'GET',
    url: lostFoundPath + '/:id/matches',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'View automatic match candidates for your own lost or found report',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const { id } = request.params;
      const item = await prisma.lostFoundItem.findUnique({ where: { id }, select: { reporterId: true } });
      if (!item) throw Errors.notFound('Lost & Found report');
      if (item.reporterId !== request.currentUser!.id) throw Errors.forbidden('Only the reporter can view item matches.');
      reply.header('Cache-Control', 'private, no-store');
      const matches = await prisma.lostFoundMatch.findMany({
        where: { OR: [{ lostItemId: id }, { foundItemId: id }] },
        include: {
          lostItem: { include: { reporter: { select: { id: true, fullName: true } } } },
          foundItem: { include: { reporter: { select: { id: true, fullName: true } } } },
        },
        orderBy: { score: 'desc' },
      });
      return { matches };
    },
  });

  typed.route({
    method: 'PATCH',
    url: lostFoundPath + '/matches/:matchId',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Confirm or dismiss a lost & found automatic match',
      params: z.object({ matchId: z.string().uuid() }),
      body: z.object({ status: z.enum(['CONFIRMED', 'DISMISSED']) }),
    },
    handler: async (request) => ({
      match: await updateLostFoundMatchStatus({
        matchId: request.params.matchId,
        userId: request.currentUser!.id,
        status: request.body.status,
      }),
    }),
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath + '/matches/:matchId/contact',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Send a message and your verified email privately to the other reporter',
      params: z.object({ matchId: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500) }),
    },
    handler: async (request, reply) => {
      const result = await contactMatchedReporter(request.params.matchId, request.currentUser!, request.body.message);
      reply.code(result.alreadySent ? 200 : 201);
      return result;
    },
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath + '/:id/contact',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Send a message and your verified email privately to the item reporter',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500) }),
    },
    handler: async (request, reply) => {
      const result = await contactLostFoundReporter(request.params.id, request.currentUser!, request.body.message);
      reply.code(result.alreadySent ? 200 : 201);
      return result;
    },
  });

  typed.route({
    method: 'PATCH',
    url: lostFoundPath + '/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Mark your own lost or found report resolved',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ status: z.literal('RESOLVED') }),
    },
    handler: async (request) => ({
      item: await resolveLostFoundReport(request.params.id, request.currentUser!.id),
    }),
  });

  registerMarketplaceRoutes(app, requireAuth, optionalAuth);
  registerCollaboratorRoutes(app, requireAuth, optionalAuth);

  // Supabase Storage Signed Upload URL
  // --------------------------------------------------------------------------
  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/storage/signed-upload',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Generate a Supabase Storage signed upload URL for item photos or shared notes PDFs',
      body: z.object({
        folder: z.enum(['lost-found', 'marketplace', 'notes', 'blueprints', 'hostel']),
        fileName: z.string().min(3).max(120),
      }).superRefine((body, context) => {
        if (body.folder === 'hostel' && !/\.(jpe?g|png|webp)$/i.test(body.fileName)) {
          context.addIssue({
            code: 'custom',
            path: ['fileName'],
            message: 'Hostel photos must be JPEG, PNG, or WebP images.',
          });
        }
      }),
    },
    handler: async (request) => {
      const supabase = getSupabaseAdmin();
      const safeFile = request.body.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const objectPath = `${request.body.folder}/${request.currentUser!.id}/${Date.now()}-${safeFile}`;

      const { data, error } = await supabase.storage
        .from(env.SUPABASE_STORAGE_BUCKET)
        .createSignedUploadUrl(objectPath);

      if (error || !data) {
        throw Errors.serviceUnavailable(error?.message ?? 'Unable to generate signed upload URL');
      }

      return {
        bucket: env.SUPABASE_STORAGE_BUCKET,
        path: objectPath,
        signedUrl: data.signedUrl,
        token: data.token,
        ...(request.body.folder === 'hostel'
          ? {
              uploadConstraints: {
                maxBytes: 5 * 1024 * 1024,
                allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'],
              },
            }
          : {}),
      };
    },
  });
}
