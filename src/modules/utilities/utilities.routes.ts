import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { createLostFoundReport, updateLostFoundMatchStatus } from './utilities.service.js';

/**
 * Registers Module 3 (Lost & Found Auto-Matcher, Campus Marketplace, Collaborator Finder, Storage) routes.
 */
export async function registerUtilitiesRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // --------------------------------------------------------------------------
  // Lost & Found
  // --------------------------------------------------------------------------
  typed.route({
    method: 'GET',
    url: '/api/v1/utilities/lost-found',
    schema: {
      tags: ['Utilities'],
      summary: 'Search and filter lost & found reports',
      security: [],
      querystring: z.object({
        kind: z.enum(['LOST', 'FOUND']).optional(),
        status: z.enum(['OPEN', 'MATCHED', 'RESOLVED']).optional(),
        category: z.string().optional(),
        q: z.string().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const q = request.query.q?.trim();
      const items = await prisma.lostFoundItem.findMany({
        where: {
          ...(request.query.kind ? { kind: request.query.kind } : {}),
          ...(request.query.status ? { status: request.query.status } : {}),
          ...(request.query.category ? { category: request.query.category.toUpperCase() } : {}),
          ...(q
            ? {
                OR: [
                  { title: { contains: q, mode: 'insensitive' } },
                  { description: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          building: { select: { id: true, code: true, name: true } },
          reporter: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { items };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/lost-found',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Post a lost or found item (automatically triggers cross-matching & dual alerts)',
      body: z.object({
        kind: z.enum(['LOST', 'FOUND']),
        title: z.string().min(3).max(120),
        description: z.string().min(5).max(800),
        category: z.string().min(2).max(50),
        buildingId: z.string().uuid().optional(),
        locationNote: z.string().max(200).optional(),
        imageUrl: z.string().url().optional(),
        occurredAt: z.string().datetime().optional(),
      }),
    },
    handler: async (request, reply) => {
      const result = await createLostFoundReport({
        reporterId: request.currentUser!.id,
        kind: request.body.kind,
        title: request.body.title,
        description: request.body.description,
        category: request.body.category,
        buildingId: request.body.buildingId,
        locationNote: request.body.locationNote,
        imageUrl: request.body.imageUrl,
        occurredAt: request.body.occurredAt ? new Date(request.body.occurredAt) : undefined,
      });
      reply.code(201);
      return result;
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/utilities/lost-found/:id/matches',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'View automatic match candidates for a lost or found report',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const matches = await prisma.lostFoundMatch.findMany({
        where: {
          OR: [{ lostItemId: request.params.id }, { foundItemId: request.params.id }],
        },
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
    url: '/api/v1/utilities/lost-found/matches/:matchId',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Confirm or dismiss a lost & found automatic match',
      params: z.object({ matchId: z.string().uuid() }),
      body: z.object({ status: z.enum(['CONFIRMED', 'DISMISSED']) }),
    },
    handler: async (request) => {
      const match = await updateLostFoundMatchStatus({
        matchId: request.params.matchId,
        userId: request.currentUser!.id,
        status: request.body.status,
      });
      return { match };
    },
  });

  // --------------------------------------------------------------------------
  // Campus Marketplace
  // --------------------------------------------------------------------------
  typed.route({
    method: 'GET',
    url: '/api/v1/utilities/marketplace',
    schema: {
      tags: ['Utilities'],
      summary: 'Explore campus marketplace items for buy, sell, or exchange',
      security: [],
      querystring: z.object({
        category: z.string().optional(),
        status: z.enum(['AVAILABLE', 'RESERVED', 'SOLD']).default('AVAILABLE'),
        q: z.string().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const q = request.query.q?.trim();
      const items = await prisma.marketplaceItem.findMany({
        where: {
          status: request.query.status,
          ...(request.query.category ? { category: request.query.category.toUpperCase() } : {}),
          ...(q
            ? {
                OR: [
                  { title: { contains: q, mode: 'insensitive' } },
                  { description: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: { seller: { select: { id: true, fullName: true, regNo: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return { items };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/marketplace',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Create a campus marketplace listing',
      body: z.object({
        title: z.string().min(3).max(120),
        description: z.string().min(5).max(800),
        category: z.string().min(2).max(50),
        priceInr: z.number().int().min(0).max(200000),
        isExchange: z.boolean().default(false),
        condition: z.string().default('GOOD'),
        imageUrl: z.string().url().optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const item = await prisma.marketplaceItem.create({
        data: {
          sellerId: request.currentUser!.id,
          title: request.body.title,
          description: request.body.description,
          category: request.body.category.toUpperCase(),
          priceInr: request.body.priceInr,
          isExchange: request.body.isExchange,
          condition: request.body.condition,
          imageUrl: request.body.imageUrl,
        },
      });
      reply.code(201);
      return { item };
    },
  });

  typed.route({
    method: 'PATCH',
    url: '/api/v1/utilities/marketplace/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Update marketplace item availability status',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ status: z.enum(['AVAILABLE', 'RESERVED', 'SOLD']) }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const existing = await prisma.marketplaceItem.findUnique({
        where: { id: request.params.id },
      });
      if (!existing) throw Errors.notFound('Marketplace item');
      if (existing.sellerId !== request.currentUser!.id) {
        throw Errors.forbidden('Only the seller can update this marketplace listing.');
      }
      const item = await prisma.marketplaceItem.update({
        where: { id: existing.id },
        data: { status: request.body.status },
      });
      return { item };
    },
  });

  // --------------------------------------------------------------------------
  // Collaborator / Teammate Finder
  // --------------------------------------------------------------------------
  typed.route({
    method: 'GET',
    url: '/api/v1/utilities/collaborators',
    schema: {
      tags: ['Utilities'],
      summary: 'Browse open project & hackathon collaborator posts',
      security: [],
      querystring: z.object({
        domain: z.string().optional(),
        skill: z.string().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const posts = await prisma.collaboratorPost.findMany({
        where: {
          isOpen: true,
          ...(request.query.domain ? { domain: request.query.domain.toUpperCase() } : {}),
          ...(request.query.skill ? { skillsNeeded: { has: request.query.skill } } : {}),
        },
        include: {
          author: { select: { id: true, fullName: true, branch: true } },
          _count: { select: { interests: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return { posts };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/collaborators',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Post a teammate or project collaborator request',
      body: z.object({
        title: z.string().min(3).max(120),
        description: z.string().min(5).max(800),
        domain: z.string().min(2).max(50),
        skillsNeeded: z.array(z.string().min(1)).min(1),
        teamSizeMax: z.number().int().min(2).max(20).default(4),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const post = await prisma.collaboratorPost.create({
        data: {
          authorId: request.currentUser!.id,
          title: request.body.title,
          description: request.body.description,
          domain: request.body.domain.toUpperCase(),
          skillsNeeded: request.body.skillsNeeded,
          teamSizeMax: request.body.teamSizeMax,
        },
      });
      reply.code(201);
      return { post };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/collaborators/:id/interest',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Express interest in joining a collaborator post (alerts post author)',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().min(2).max(500) }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const post = await prisma.collaboratorPost.findUnique({ where: { id: request.params.id } });
      if (!post || !post.isOpen) throw Errors.notFound('Open collaborator post');
      if (post.authorId === request.currentUser!.id) {
        throw Errors.badRequest('You cannot apply to your own collaborator post.');
      }

      const interest = await prisma.collaboratorInterest.create({
        data: {
          postId: post.id,
          userId: request.currentUser!.id,
          message: request.body.message,
        },
      });

      await dispatchNotification({
        userId: post.authorId,
        module: 'UTILITIES',
        eventType: 'COLLABORATOR_INTEREST',
        title: `New teammate request: ${post.title}`,
        body: `${request.currentUser!.fullName}: "${request.body.message.slice(0, 100)}"`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Response to your open collaborator post',
        },
        payload: { postId: post.id, interestId: interest.id },
      });

      reply.code(201);
      return { interest };
    },
  });

  // --------------------------------------------------------------------------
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
