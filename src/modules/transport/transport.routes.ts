import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { createOptionalAuth } from '../../plugins/auth.js';
import { compareCabFaresLive } from './cab-comparator.js';

/**
 * Registers Module 5 (Transportation: Cab Fare Comparison + Redirect & Static Routes).
 * Note: Live shuttle tracking is intentionally excluded per project requirements.
 */
export async function registerTransportRoutes(app: FastifyInstance): Promise<void> {
  const optionalAuth = createOptionalAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'POST',
    url: '/api/v1/transport/cabs/compare',
    preHandler: [optionalAuth],
    schema: {
      tags: ['Transport'],
      summary: 'Compare Vellore cab fares across Maya Call Taxi, Red Taxi, and Rapido with live website tariffs',
      security: [],
      body: z.object({
        pickup: z.object({
          label: z.string().min(2),
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
        }),
        drop: z.object({
          label: z.string().min(2),
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
        }),
      }),
    },
    handler: async (request) => {
      const comparison = await compareCabFaresLive(request.body.pickup, request.body.drop);

      const prisma = getPrisma();
      await prisma.cabFareQueryLog.create({
        data: {
          userId: request.currentUser?.id ?? null,
          pickupLabel: request.body.pickup.label,
          pickupLat: request.body.pickup.lat,
          pickupLng: request.body.pickup.lng,
          dropLabel: request.body.drop.label,
          dropLat: request.body.drop.lat,
          dropLng: request.body.drop.lng,
          quotesJson: comparison as object,
        },
      });

      return comparison;
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/transport/routes',
    schema: {
      tags: ['Transport'],
      summary: 'Get static campus transport routes and scheduled timings (no live tracking)',
      security: [],
    },
    handler: async () => {
      const prisma = getPrisma();
      const routes = await prisma.transportRoute.findMany({ orderBy: { name: 'asc' } });
      return { routes };
    },
  });
}
