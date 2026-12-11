import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import {
  addMessCreditInquiry,
  buyMessCreditListing,
  cancelMessCreditTransaction,
  completeMessCreditTransaction,
  createMessCreditListing,
  estimateMessQueue,
  getMessCreditBalances,
  getMonthlyCreditSummary,
  listMessCreditTransactions,
  listMessCreditUsageLogs,
  recordMessCreditUsage,
  resolveQueueSource,
  scanMessBillImage,
  setMonthlyCreditTotal,
  updateMessCreditStatus,
  upsertMessCreditBalance,
} from './dining.service.js';
import {
  FALLBACK_LISTINGS,
  FALLBACK_MESSES,
  getFallbackMenusForMess,
  getFixedMenuByCategory,
  MESS_MAP_POI_BY_CODE,
  withDevDbFallback,
} from './dining.fallback.js';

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
      summary: 'Discover campus messes and restaurants with timings, average ratings, and live queue estimates',
      security: [],
      querystring: z.object({
        type: z.enum(['VEG', 'NON_VEG', 'SPECIAL', 'PAID', 'FOOD_PARK', 'RESTAURANT']).optional(),
        category: z.enum(['MESS', 'RESTAURANT']).optional(),
      }),
    },
    handler: async (request) => {
      const { type, category } = request.query;
      return withDevDbFallback(
        async () => {
          const prisma = getPrisma();
          const where = type
            ? { type }
            : category === 'RESTAURANT'
              ? { type: { in: ['FOOD_PARK' as const, 'RESTAURANT' as const] } }
              : category === 'MESS'
                ? { type: { in: ['VEG' as const, 'NON_VEG' as const, 'SPECIAL' as const, 'PAID' as const] } }
                : undefined;

          const messes = await prisma.mess.findMany({ where, orderBy: { name: 'asc' } });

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
                mapPoiId: MESS_MAP_POI_BY_CODE[mess.code],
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
        () => ({
          messes: FALLBACK_MESSES.filter((m) =>
            type
              ? m.type === type
              : category === 'RESTAURANT'
                ? m.type === 'FOOD_PARK' || m.type === 'RESTAURANT'
                : category === 'MESS'
                  ? m.type === 'VEG' || m.type === 'NON_VEG' || m.type === 'SPECIAL' || m.type === 'PAID'
                  : true
          ),
        })
      );
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/restaurants',
    schema: {
      tags: ['Dining'],
      summary: 'List VIT Vellore campus restaurants and food courts with timings, ratings, and queue estimates',
      security: [],
    },
    handler: async () => {
      return withDevDbFallback(
        async () => {
          const prisma = getPrisma();
          const restaurants = await prisma.mess.findMany({
            where: { type: { in: ['FOOD_PARK', 'RESTAURANT'] } },
            orderBy: { name: 'asc' },
          });

          const enriched = await Promise.all(
            restaurants.map(async (restaurant) => {
              const [queue, ratingAgg] = await Promise.all([
                estimateMessQueue(restaurant.id),
                prisma.messReview.aggregate({
                  where: { messId: restaurant.id },
                  _avg: { rating: true },
                  _count: { rating: true },
                }),
              ]);
              return {
                ...restaurant,
                mapPoiId: MESS_MAP_POI_BY_CODE[restaurant.code],
                queue,
                ratingSummary: {
                  average: ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : null,
                  reviewCount: ratingAgg._count.rating,
                },
              };
            })
          );

          return { restaurants: enriched };
        },
        () => ({
          restaurants: FALLBACK_MESSES.filter(
            (m) => m.type === 'FOOD_PARK' || m.type === 'RESTAURANT'
          ),
        })
      );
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
      return withDevDbFallback(
        async () => {
          const prisma = getPrisma();
          const menus = await prisma.messMenu.findMany({
            where: {
              messId: request.params.id,
              ...(request.query.dayOfWeek !== undefined
                ? { dayOfWeek: request.query.dayOfWeek }
                : {}),
            },
            orderBy: [{ dayOfWeek: 'asc' }, { mealType: 'asc' }],
          });
          if (menus.length > 0) return { menus };
          return { menus: getFallbackMenusForMess(request.params.id, request.query.dayOfWeek) };
        },
        () => ({ menus: getFallbackMenusForMess(request.params.id, request.query.dayOfWeek) })
      );
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/menus/:category',
    schema: {
      tags: ['Dining'],
      summary: 'Get fixed day-wise menu for Special, Veg, or Non-Veg mess',
      security: [],
      params: z.object({ category: z.enum(['SPECIAL', 'VEG', 'NON_VEG']) }),
      querystring: z.object({
        dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
      }),
    },
    handler: async (request) => ({
      menus: getFixedMenuByCategory(request.params.category, request.query.dayOfWeek),
    }),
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
      return withDevDbFallback(
        async () => {
          const prisma = getPrisma();
          const listings = await prisma.messCreditListing.findMany({
            where: {
              status: request.query.status,
              mess: { type: 'PAID' },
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
        () => ({
          listings: FALLBACK_LISTINGS.filter(
            (l) =>
              l.status === request.query.status &&
              l.mess.type === 'PAID' &&
              (!request.query.messId || l.messId === request.query.messId)
          ),
        })
      );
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
        creditsCount: z.number().int().min(100).max(9000).default(100),
        askingPriceInr: z.number().int().min(0).max(9000),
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

      const userId = request.currentUser!.id;
      const inquiries = await prisma.messCreditInquiry.findMany({
        where: {
          listingId: listing.id,
          ...(listing.sellerId === userId ? {} : {
            OR: [
              { senderId: userId },
              { senderId: listing.sellerId, listing: { inquiries: { some: { senderId: userId } } } },
            ],
          }),
        },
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

  // Paid Mess Credit Balances (L-PAID, K-PAID, F-PAID, T-PAID)
  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/balances',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Get remaining mess credits for the authenticated student across paid messes (L-PAID, K-PAID, F-PAID, T-PAID)',
    },
    handler: async (request) => {
      const balances = await getMessCreditBalances(request.currentUser!.id);
      return { balances };
    },
  });

  typed.route({
    method: 'PUT',
    url: '/api/v1/dining/mess-credits/balances',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Set or update remaining mess credits for a paid mess (by messId or messCode)',
      body: z
        .object({
          messId: z.string().uuid().optional(),
          messCode: z.string().min(2).max(40).optional(),
          remainingCredits: z.number().int().min(0).max(9000),
        })
        .refine((data) => Boolean(data.messId || data.messCode), {
          message: 'Either messId or messCode must be provided.',
        }),
    },
    handler: async (request) => {
      const balance = await upsertMessCreditBalance({
        userId: request.currentUser!.id,
        messId: request.body.messId,
        messCode: request.body.messCode,
        remainingCredits: request.body.remainingCredits,
      });
      return { balance };
    },
  });

  // Mess Credit Transactions (Buy, Transfer Complete, Cancel, History)
  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/listings/:id/buy',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Reserve and initiate purchase of an open mess credit listing',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const transaction = await buyMessCreditListing({
        listingId: request.params.id,
        buyerId: request.currentUser!.id,
        buyerName: request.currentUser!.fullName,
      });
      reply.code(201);
      return { transaction };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/transactions',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'List mess credit buy/sell transaction history for the authenticated student',
    },
    handler: async (request) => {
      const transactions = await listMessCreditTransactions(request.currentUser!.id);
      return { transactions };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/transactions/:id/complete',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Complete a pending mess credit transaction and transfer credit balances',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const transaction = await completeMessCreditTransaction({
        transactionId: request.params.id,
        userId: request.currentUser!.id,
      });
      return { transaction };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/transactions/:id/cancel',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Cancel a pending mess credit transaction and reopen the listing',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request) => {
      const transaction = await cancelMessCreditTransaction({
        transactionId: request.params.id,
        userId: request.currentUser!.id,
      });
      return { transaction };
    },
  });

  // Paid Mess Credit Management (One-time Monthly Total + Auto-Renew, Bill OCR Scan, Manual Entry)
  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/summary',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Get monthly total & remaining credits (auto-renews on the 1st of every month)',
    },
    handler: async (request) => {
      return getMonthlyCreditSummary(request.currentUser!.id);
    },
  });

  typed.route({
    method: 'PUT',
    url: '/api/v1/dining/mess-credits/monthly-total',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Save initial monthly total credits (saved once, auto-renews on the 1st of each month)',
      body: z.object({
        totalCredits: z.number().int().min(1).max(9000),
      }),
    },
    handler: async (request) => {
      return setMonthlyCreditTotal(request.currentUser!.id, request.body.totalCredits);
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/usage/scan-bill',
    preHandler: [requireAuth],
    config: { bodyLimit: 8 * 1024 * 1024 },
    schema: {
      tags: ['Dining'],
      summary: 'Scan a paid mess bill photo with OCR to extract items eaten, credits used, and date',
      body: z.object({
        imageBase64: z.string().min(20),
      }),
    },
    handler: async (request) => {
      return scanMessBillImage(request.body.imageBase64);
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/dining/mess-credits/usage',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'List date-wise credit consumption history',
    },
    handler: async (request) => {
      const logs = await listMessCreditUsageLogs(request.currentUser!.id);
      return { logs };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/dining/mess-credits/usage',
    preHandler: [requireAuth],
    schema: {
      tags: ['Dining'],
      summary: 'Record eaten items and deduct used credits from monthly credit balance',
      body: z.object({
        consumedDate: z.string().min(8),
        items: z.array(z.string().trim().min(1).max(120)).min(1).max(30),
        creditsUsed: z.number().int().min(1).max(9000),
        source: z.enum(['BILL_SCAN', 'MANUAL']).default('MANUAL'),
        rawBillText: z.string().max(4000).optional(),
      }),
    },
    handler: async (request, reply) => {
      const parsedDate = new Date(request.body.consumedDate);
      if (Number.isNaN(parsedDate.getTime())) {
        throw Errors.badRequest('Invalid consumedDate.');
      }
      const result = await recordMessCreditUsage({
        userId: request.currentUser!.id,
        consumedDate: parsedDate,
        items: request.body.items,
        creditsUsed: request.body.creditsUsed,
        source: request.body.source,
        rawBillText: request.body.rawBillText,
      });
      reply.code(201);
      return result;
    },
  });
}
