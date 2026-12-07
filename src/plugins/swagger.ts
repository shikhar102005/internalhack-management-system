import type { FastifyInstance } from 'fastify';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUI from '@fastify/swagger-ui';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';

/**
 * Registers OpenAPI 3.1 Swagger generation and interactive UI at /docs.
 */
export async function registerSwagger(app: FastifyInstance): Promise<void> {
  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'VIT Unified Campus Platform API',
        description:
          'Backend API for IEEE CS Internal Hackathon Track 03 (Navigation, Food & Mess Credits, Student Utilities, Academics, Cab Comparison, Events, Campus Services, VTOP Integration & 2-Tier Notifications).',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
      security: [{ bearerAuth: [] }],
      tags: [
        { name: 'System', description: 'Health and readiness checks' },
        { name: 'Auth', description: 'Supabase Auth session wrappers and profile sync' },
        { name: 'Integration', description: 'VTOP timetable/profile importer and privacy-scoped Form Autofill' },
        { name: 'Notifications', description: '2-tier requirement-first smart notifications & SSE stream' },
        { name: 'Navigation', description: 'Indoor floor blueprints and cross-floor A* pathfinding' },
        { name: 'Dining', description: 'Mess menus, reviews, queue estimation, and Mess Credit coordination' },
        { name: 'Utilities', description: 'Lost & Found auto-matcher, Marketplace, Collaborators, Storage' },
        { name: 'Academics', description: 'Shared notes, study groups, and timetable free-slot detector' },
        { name: 'Transport', description: 'Cab fare comparison with deep-links & static routes' },
        { name: 'Events', description: 'Campus events, capacity-checked registrations, clubs, and meetups' },
        { name: 'Services', description: 'Laundry status tracking and campus facility directory' },
      ],
    },
    transform: jsonSchemaTransform,
  });

  await app.register(fastifySwaggerUI, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}
