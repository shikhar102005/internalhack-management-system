import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { compareCabFaresLive, listPublishedTransportFares } from './cab-comparator.js';
import { searchGooglePlaces } from './google-maps.js';

const label = z.string().trim().min(2).max(300);
const routePoint = z.union([
  z.object({ label, placeId: z.string().regex(/^[A-Za-z0-9_-]{1,300}$/) }),
  z.object({ label, lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
]);

/** Registers place search, auto and cab fare comparison, and campus route schedules. */
export async function registerTransportRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'POST',
    url: '/api/v1/transport/places/search',
    config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
    schema: {
      tags: ['Transport'], summary: 'Search Google Maps for pickup and drop-off locations', security: [],
      body: z.object({ input: z.string().trim().min(3).max(200) }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return { places: await searchGooglePlaces(request.body.input) };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/transport/fares',
    schema: { tags: ['Transport'], summary: 'Read published Vellore auto and cab rates', security: [] },
    handler: async () => await listPublishedTransportFares(),
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/transport/cabs/compare',
    config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
    schema: {
      tags: ['Transport'],
      summary: 'Compare auto and cab fares using Google Maps driving routes, live Rapido quotes, and published provider rates',
      security: [],
      body: z.object({ pickup: routePoint, drop: routePoint }),
    },
    handler: async (request, reply) => {
      const { pickup, drop } = request.body;
      if ('placeId' in pickup && 'placeId' in drop && pickup.placeId === drop.placeId) {
        throw Errors.badRequest('Choose different pickup and drop-off locations.');
      }
      if ('lat' in pickup && 'lat' in drop && pickup.lat === drop.lat && pickup.lng === drop.lng) {
        throw Errors.badRequest('Choose different pickup and drop-off locations.');
      }
      reply.header('Cache-Control', 'no-store');
      return await compareCabFaresLive(pickup, drop);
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
