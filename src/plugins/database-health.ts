import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../lib/prisma.js';

const modulesSchema = z.object({
  academics: z.boolean(),
  utilities: z.boolean(),
  vtop: z.boolean(),
  hostel: z.boolean(),
});
type DatabaseModules = z.infer<typeof modulesSchema>;

export function registerDatabaseHealth(app: FastifyInstance) {
  app.withTypeProvider<ZodTypeProvider>().route({
    method: 'GET',
    url: '/health/db',
    schema: {
      tags: ['System'],
      summary: 'Check PostgreSQL and the Academics, Utilities, VTOP and Hostel schemas',
      security: [],
      response: {
        200: z.object({ status: z.literal('ok'), modules: modulesSchema }),
        503: z.discriminatedUnion('status', [
          z.object({ status: z.literal('schema_missing'), modules: modulesSchema }),
          z.object({ status: z.literal('unavailable') }),
        ]),
      },
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const [modules] = await getPrisma().$queryRaw<DatabaseModules[]>`
          SELECT
            to_regclass('public.courses') IS NOT NULL
              AND to_regclass('public.timetable_slots') IS NOT NULL
              AND to_regclass('public.shared_notes') IS NOT NULL
              AND to_regclass('public.note_votes') IS NOT NULL
              AND to_regclass('public.study_groups') IS NOT NULL
              AND to_regclass('public.study_group_members') IS NOT NULL AS academics,
            to_regclass('public.lost_found_items') IS NOT NULL
              AND to_regclass('public.lost_found_matches') IS NOT NULL
              AND to_regclass('public.marketplace_items') IS NOT NULL
              AND to_regclass('public.collaborator_posts') IS NOT NULL
              AND to_regclass('public.collaborator_interests') IS NOT NULL AS utilities,
            to_regclass('public.vtop_timetable_imports') IS NOT NULL AND (
              SELECT COUNT(*) = 7
              FROM information_schema.columns
              WHERE table_schema = 'public' AND (
                (table_name = 'user_profiles' AND column_name IN (
                  'vtop_username', 'vtop_portal', 'vtop_cookies_encrypted', 'vtop_password_encrypted'
                )) OR (table_name = 'campus_events' AND column_name IN (
                  'external_event_id', 'external_source', 'vtop_action_payload'
                ))
              )
            ) AS vtop,
            to_regclass('public.hostel_requests') IS NOT NULL AND (
              SELECT COUNT(*) = 2 FROM information_schema.columns WHERE table_schema = 'public'
                AND table_name = 'notification_outbox' AND column_name IN ('next_attempt_at', 'receipt_expires_at')
            ) AS hostel
        `;
        if (!modules) {
          request.log.warn('Database readiness query returned no result');
          return reply.code(503).send({ status: 'unavailable' });
        }
        if (!modules.academics || !modules.utilities || !modules.vtop || !modules.hostel) {
          return reply.code(503).send({ status: 'schema_missing', modules });
        }
        return reply.code(200).send({ status: 'ok', modules });
      } catch {
        request.log.warn('Database readiness check failed');
        return reply.code(503).send({ status: 'unavailable' });
      }
    },
  });
}
