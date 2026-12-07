import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { computeIndoorRoute } from './navigation.service.js';

/**
 * Registers Module 1 (Campus Indoor Navigation) routes.
 */
export async function registerNavigationRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/navigation/buildings',
    schema: {
      tags: ['Navigation'],
      summary: 'List campus academic blocks with outdoor GPS coordinates for block-to-indoor handover',
      security: [],
    },
    handler: async () => {
      const prisma = getPrisma();
      const buildings = await prisma.building.findMany({
        orderBy: { code: 'asc' },
        include: {
          floors: {
            orderBy: { floorNumber: 'asc' },
            select: { id: true, floorNumber: true, label: true, blueprintUrl: true },
          },
        },
      });
      return { buildings };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/navigation/buildings/:code/floors',
    schema: {
      tags: ['Navigation'],
      summary: 'Get floor-wise top-view blueprints and indoor navigation nodes/edges for a block',
      security: [],
      params: z.object({ code: z.string().min(1) }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const building = await prisma.building.findUnique({
        where: { code: request.params.code.toUpperCase() },
        include: {
          floors: {
            orderBy: { floorNumber: 'asc' },
            include: {
              nodes: {
                orderBy: { code: 'asc' },
                include: { outgoingEdges: true },
              },
            },
          },
        },
      });
      if (!building) {
        throw Errors.notFound('Building');
      }
      return { building };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/navigation/search',
    schema: {
      tags: ['Navigation'],
      summary: 'Search classrooms, labs, faculty cabins, lifts, or entrances across campus buildings',
      security: [],
      querystring: z.object({
        q: z.string().min(1),
        buildingCode: z.string().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const term = request.query.q.trim().toLowerCase();
      const results = await prisma.navNode.findMany({
        where: {
          searchableText: { contains: term, mode: 'insensitive' },
          ...(request.query.buildingCode
            ? { floor: { building: { code: request.query.buildingCode.toUpperCase() } } }
            : {}),
        },
        include: {
          floor: {
            include: {
              building: { select: { id: true, code: true, name: true, latitude: true, longitude: true } },
            },
          },
        },
        take: 25,
      });
      return { results };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/navigation/route',
    schema: {
      tags: ['Navigation'],
      summary: 'Compute step-by-step indoor route (corridors, stairs, lifts) using A*',
      security: [],
      querystring: z.object({
        fromNodeId: z.string().uuid(),
        toNodeId: z.string().uuid(),
        accessibleOnly: z
          .enum(['true', 'false'])
          .optional()
          .transform((v) => v === 'true'),
      }),
    },
    handler: async (request) => computeIndoorRoute(request.query),
  });
}
