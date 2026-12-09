import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { publishUtilityAlerts, saveContactAlert } from './utility-alerts.js';

const listingStatus = z.enum(['AVAILABLE', 'RESERVED', 'SOLD']);
const path = '/api/v1/utilities/marketplace';

export function registerMarketplaceRoutes(app: FastifyInstance, requireAuth: preHandlerAsyncHookHandler, optionalAuth: preHandlerAsyncHookHandler) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: path,
    preHandler: [optionalAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Browse Marketplace listings or view your own sales and exchanges',
      security: [],
      querystring: z.object({
        category: z.string().trim().max(50).optional(),
        status: listingStatus.optional(),
        kind: z.enum(['SALE', 'EXCHANGE']).optional(),
        q: z.string().trim().max(120).optional(),
        mine: z.enum(['true', 'false']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const { mine, q, status, category, kind } = request.query;
      const userId = request.currentUser?.id;
      if (mine === 'true' && !userId) throw Errors.unauthorized();
      reply.header('Cache-Control', 'private, no-store');

      const items = await getPrisma().marketplaceItem.findMany({
        where: {
          sellerId: mine === 'true' ? userId : undefined,
          status: status ?? (mine === 'true' ? undefined : 'AVAILABLE'),
          category: category?.toUpperCase(),
          isExchange: kind ? kind === 'EXCHANGE' : undefined,
          OR: q ? [
            { title: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
          ] : undefined,
        },
        include: { seller: { select: { id: true, fullName: true, regNo: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return {
        items: items.map((item) => ({
          ...item,
          seller: { ...item.seller, regNo: item.seller.id === userId ? item.seller.regNo : null },
        })),
      };
    },
  });

  typed.route({
    method: 'POST',
    url: path,
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Create a campus marketplace listing',
      body: z.object({
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().min(5).max(800),
        category: z.string().trim().min(2).max(50),
        priceInr: z.number().int().min(0).max(200000),
        isExchange: z.boolean().default(false),
        condition: z.string().trim().min(2).max(50).default('GOOD'),
        imageUrl: z.url({ protocol: /^https?$/ }).optional(),
      }),
    },
    handler: async (request, reply) => {
      const item = await getPrisma().marketplaceItem.create({
        data: {
          ...request.body,
          sellerId: request.currentUser!.id,
          category: request.body.category.toUpperCase(),
        },
      });
      reply.code(201);
      return { item };
    },
  });

  typed.route({
    method: 'PATCH',
    url: path + '/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Update marketplace item availability status',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ status: listingStatus }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const existing = await prisma.marketplaceItem.findUnique({ where: { id: request.params.id } });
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

  typed.route({
    method: 'POST',
    url: path + '/:id/inquire',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Send an inquiry and your verified email privately to a seller',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500) }),
    },
    handler: async (request, reply) => {
      const { id } = request.params;
      const sender = request.currentUser!;
      const alert = await getPrisma().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM marketplace_items WHERE id = ${id}::uuid FOR UPDATE`;
        const listing = await tx.marketplaceItem.findUnique({ where: { id } });
        if (!listing) throw Errors.notFound('Marketplace item');
        if (listing.sellerId === sender.id) throw Errors.badRequest('You cannot inquire about your own listing.');
        if (listing.status !== 'AVAILABLE') throw Errors.conflict('This listing is no longer available.');

        return saveContactAlert(tx, sender, request.body.message, { key: 'listingId', id }, {
          userId: listing.sellerId,
          eventType: 'MARKETPLACE_INQUIRY',
          title: `Inquiry about ${listing.title}`,
          reason: 'A student responded to your marketplace listing',
        });
      }, { isolationLevel: 'ReadCommitted' });

      if (alert) publishUtilityAlerts([alert]);
      reply.code(alert ? 201 : 200);
      return { sent: true, alreadySent: !alert };
    },
  });
}
