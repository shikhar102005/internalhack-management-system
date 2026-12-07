import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import {
  addMessCreditInquiry,
  createMessCreditListing,
  estimateMessQueue,
  resolveQueueSource,
  updateMessCreditStatus,
} from './dining.service.js';

/**
 * Registers Module 2 (Food & Dining + Notification-Based Mess Credit Marketplace) routes.
 */
export async function registerDiningRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/messes',
    schema: {
      tags: ['Dining'],
      summary: 'Discover campus messes with timings, average ratings, and live queue estimates',
      security: [],
    },
    handler: async () => {
      const prisma = getPrisma();
      const messes = await prisma.mess.findMany({ orderBy: { name: 'asc' } });

      const enriched = await Promise.all(
        messes.map(async (mess) => {
          const [queue, ratingAgg] = await Promise.all([
            estimateMessQueue(mess.id),
            prisma.messReview.aggregate({
              where: { messId: mess.id },
              _avg: { rating: true },
              _count: { rating: true },
            }),
          ]);
          return {
            ...mess,
            queue,
            ratingSummary: {
              average: ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : null,
              reviewCount: ratingAgg._count.rating,
            },
          };
        })
      );

      return { messes: enriched };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/messes/:id/menus',
    schema: {
      tags: ['Dining'],
      summary: 'Get weekly or day-filtered mess menus',
      security: [],
      params: z.object({ id: z.string().uuid() }),
      querystring: z.object({
        dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const menus = await prisma.messMenu.findMany({
        where: {
          messId: request.params.id,
          ...(request.query.dayOfWeek !== undefined ? { dayOfWeek: request.query.dayOfWeek } : {}),
        },
        orderBy: [{ dayOfWeek: 'asc' }, { mealType: 'asc' }],
      });
      return { menus };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/messes/:id/reviews',
    schema: {
      tags: ['Dining'],
      summary: 'List dish and mess reviews',
      security: [],
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const reviews = await prisma.messReview.findMany({
        where: { messId: request.params.id },
        include: { user: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { reviews };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/messes/:id/reviews',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Submit a review and rating for a mess or specific dish',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        dishName: z.string().max(100).optional(),
        rating: z.number().int().min(1).max(5),
        comment: z.string().max(500).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const mess = await prisma.mess.findUnique({ where: { id: request.params.id } });
      if (!mess) throw Errors.notFound('Mess');

      const review = await prisma.messReview.create({
        data: {
          messId: mess.id,
          userId: request.currentUser!.id,
          dishName: request.body.dishName,
          rating: request.body.rating,
          comment: request.body.comment,
        },
      });
      reply.code(201);
      return { review };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/messes/:id/queue',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Report live mess queue wait time and crowd level',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        estimatedWaitMinutes: z.number().int().min(0).max(120),
        crowdLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const mess = await prisma.mess.findUnique({ where: { id: request.params.id } });
      if (!mess) throw Errors.notFound('Mess');

      await prisma.messQueueSnapshot.create({
        data: {
          messId: mess.id,
          reportedByUserId: request.currentUser!.id,
          estimatedWaitMinutes: request.body.estimatedWaitMinutes,
          crowdLevel: request.body.crowdLevel,
          source: resolveQueueSource(request.currentUser!.role),
        },
      });

      const queue = await estimateMessQueue(mess.id);
      reply.code(201);
      return { queue };
    },
  });

  // Mess Credit Marketplace (Notification + Buyer-Seller Inquiry Coordination)
  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/listings',
    schema: {
      tags: ['Dining'],
      summary: 'Browse mess credit availability listings',
      security: [],
      querystring: z.object({
        status: z.enum(['OPEN', 'RESERVED', 'COMPLETED', 'CANCELLED']).default('OPEN'),
        messId: z.string().uuid().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const listings = await prisma.messCreditListing.findMany({
        where: {
          status: request.query.status,
          ...(request.query.messId ? { messId: request.query.messId } : {}),
        },
        include: {
          mess: { select: { id: true, name: true, block: true, type: true } },
          seller: { select: { id: true, fullName: true, regNo: true } },
          _count: { select: { inquiries: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return { listings };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/listings',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Post unused mess credit listing (notifies matching watchers)',
      body: z.object({
        messId: z.string().uuid(),
        mealType: z.enum(['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER']),
        validDate: z.string().datetime(),
        creditsCount: z.number().int().min(1).max(10).default(1),
        askingPriceInr: z.number().int().min(0).max(1000),
        notes: z.string().max(400).optional(),
        contactHint: z.string().max(200).optional(),
      }),
    },
    handler: async (request, reply) => {
      const listing = await createMessCreditListing({
        sellerId: request.currentUser!.id,
        messId: request.body.messId,
        mealType: request.body.mealType,
        validDate: new Date(request.body.validDate),
        creditsCount: request.body.creditsCount,
        askingPriceInr: request.body.askingPriceInr,
        notes: request.body.notes,
        contactHint: request.body.contactHint,
      });
      reply.code(201);
      return { listing };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/listings/:id/inquiries',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'View buyer-seller coordination thread on a mess credit listing',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const listing = await prisma.messCreditListing.findUnique({
        where: { id: request.params.id },
      });
      if (!listing) throw Errors.notFound('Mess credit listing');

      const inquiries = await prisma.messCreditInquiry.findMany({
        where: { listingId: listing.id },
        include: { sender: { select: { id: true, fullName: true, regNo: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return { listing, inquiries };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/listings/:id/inquire',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Send a coordination message to the seller/buyer on a mess credit listing',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().min(1).max(500) }),
    },
    handler: async (request, reply) => {
      const inquiry = await addMessCreditInquiry({
        listingId: request.params.id,
        senderId: request.currentUser!.id,
        senderName: request.currentUser!.fullName,
        message: request.body.message,
      });
      reply.code(201);
      return { inquiry };
    },
  });

  typed.route({
    method: 'PATCH',
    url: '/api/v1/dining/mess-credits/listings/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Update mess credit listing status (OPEN, RESERVED, COMPLETED, CANCELLED)',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        status: z.enum(['OPEN', 'RESERVED', 'COMPLETED', 'CANCELLED']),
      }),
    },
    handler: async (request) => {
      const listing = await updateMessCreditStatus({
        listingId: request.params.id,
        userId: request.currentUser!.id,
        status: request.body.status,
      });
      return { listing };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/watches',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'List active mess credit watch alerts for current student',
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const watches = await prisma.messCreditWatch.findMany({
        where: { userId: request.currentUser!.id },
        include: { mess: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return { watches };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/watches',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Subscribe to Tier 1 alerts when matching mess credits are listed',
      body: z.object({
        messId: z.string().uuid().optional(),
        maxPriceInr: z.number().int().min(0).max(1000).optional(),
      }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const watch = await prisma.messCreditWatch.create({
        data: {
          userId: request.currentUser!.id,
          messId: request.body.messId ?? null,
          maxPriceInr: request.body.maxPriceInr ?? null,
          isActive: true,
        },
      });
      reply.code(201);
      return { watch };
    },
  });

  typed.route({
    method: 'DELETE',
    url: '/api/v1/dining/mess-credits/watches/:id',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Deactivate a mess credit watch subscription',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const existing = await prisma.messCreditWatch.findFirst({
        where: { id: request.params.id, userId: request.currentUser!.id },
      });
      if (!existing) throw Errors.notFound('Mess credit watch');
      await prisma.messCreditWatch.delete({ where: { id: existing.id } });
      return { deleted: true };
    },
  });
}
