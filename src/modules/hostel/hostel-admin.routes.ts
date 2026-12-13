import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.js';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth, requireRole } from '../../plugins/auth.js';
import { hasHostelPairingGrant } from './hostel-pairing-access.js';
import { hostelTestPage } from './hostel-test-page.js';
import { configureWhatsAppGroup, createNotificationChannel, getWhatsAppDevicePairing, getWhatsAppGroupStatus } from './notification-channel.js';

export function registerHostelAdminRoutes(app: FastifyInstance): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const requireAuth = createRequireAuth();
  const adminOnly = [requireAuth, requireRole('ADMIN')];
  const pairingAccess = [requireAuth, async (request: FastifyRequest) => {
    const user = request.currentUser;
    if (user?.role === 'ADMIN' || (user && user.id === env.HOSTEL_WHATSAPP_OPERATOR_ID) ||
        hasHostelPairingGrant(request.headers['x-hostel-pairing-grant'], env.WHATSAPP_SENDER_SECRET)) return;
    throw Errors.forbidden('This VITSY account needs hostel sender access. Sign in with the designated operator account or open a current sender pairing link.');
  }];

  typed.route({
    method: 'GET',
    url: '/api/v1/hostel/operator/whatsapp-qr',
    config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
    schema: { tags: ['Hostel'], summary: 'Get a WhatsApp QR using a private, expiring operator link' },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const authorization = request.headers.authorization;
      const grant = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined;
      if (!hasHostelPairingGrant(grant, env.WHATSAPP_SENDER_SECRET, 'qr')) {
        throw Errors.forbidden('This QR link is invalid or expired. Open a current pairing link.');
      }
      return getWhatsAppDevicePairing();
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/hostel/admin/whatsapp-device',
    preHandler: pairingAccess,
    config: { rateLimit: { max: 12, timeWindow: '1 minute', hook: 'preHandler' } },
    schema: { tags: ['Hostel'], summary: 'Get the private hostel WhatsApp pairing QR or connection status' },
    handler: async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return getWhatsAppDevicePairing();
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/admin/whatsapp-device',
    preHandler: pairingAccess,
    config: { rateLimit: { max: 3, timeWindow: '1 minute', hook: 'preHandler' } },
    schema: {
      tags: ['Hostel'],
      summary: 'Get a phone linking code for the shared hostel WhatsApp sender',
      body: z.object({
        phone: z.string().trim().max(24).transform(normalizeHostelWhatsAppPhone)
          .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/)),
      }).strict(),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return getWhatsAppDevicePairing(request.body.phone);
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/hostel/admin/whatsapp-groups',
    preHandler: adminOnly,
    schema: { tags: ['Hostel'], summary: 'Read the shared WhatsApp group setup' },
    handler: async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      try {
        return await getWhatsAppGroupStatus();
      } catch {
        throw Errors.serviceUnavailable('Unable to check the WhatsApp group setup. Try again shortly.');
      }
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/groups/:target/invite',
    preHandler: adminOnly,
    schema: {
      tags: ['Hostel'],
      summary: 'Configure a WhatsApp group from its invite URL (admin only)',
      params: z.object({ target: z.enum(['cleaning', 'maintenance']) }),
      body: z.object({
        inviteUrl: z.string().trim().max(256).url().refine((value) => {
          try {
            const url = new URL(value);
            return (
              url.origin === 'https://chat.whatsapp.com' &&
              !url.username && !url.password &&
              /^\/[A-Za-z0-9]+\/?$/.test(url.pathname)
            );
          } catch {
            return false;
          }
        }, 'Must be a WhatsApp group invite URL'),
      }).strict(),
    },
    handler: async (request) => {
      try {
        await configureWhatsAppGroup({
          target: request.params.target,
          inviteUrl: request.body.inviteUrl,
        });
      } catch {
        throw Errors.serviceUnavailable('Unable to configure the WhatsApp group. Check sender readiness.');
      }
      return { status: 'configured' as const, target: request.params.target };
    },
  });

  if (env.NODE_ENV === 'production' && !env.HOSTEL_TEST_UI_ENABLED) return;
  const testSendPreHandlers = env.NODE_ENV === 'production'
    ? adminOnly
    : [requireAuth];
  const require = createRequire(import.meta.url);
  const qrDecoderScript = readFile(require.resolve('jsqr'), 'utf8');

  app.route({
    method: 'GET',
    url: '/hostel-test',
    schema: {
      tags: ['Hostel'],
      summary: 'Open the development WhatsApp test page',
      security: [],
    },
    handler: async (_request, reply) =>
      reply.type('text/html; charset=utf-8').send(hostelTestPage),
  });

  app.route({
    method: 'GET',
    url: '/hostel-test/qr-decoder.js',
    schema: {
      tags: ['Hostel'],
      summary: 'Serve the locally bundled QR image decoder',
      security: [],
    },
    handler: async (_request, reply) =>
      reply
        .type('application/javascript; charset=utf-8')
        .header('cache-control', 'public, max-age=3600')
        .send(await qrDecoderScript),
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/hostel/test-delivery',
    preHandler: testSendPreHandlers,
    config: {
      rateLimit: {
        max: 1,
        timeWindow: '1 hour',
        groupId: 'hostel-test-delivery',
        hook: 'preHandler',
        keyGenerator: (request) => request.currentUser?.id ?? request.ip,
      },
    },
    schema: {
      tags: ['Hostel'],
      summary: 'Send a one-off WhatsApp test message (admin-only in enabled production)',
      body: z.object({
        target: z.enum(['cleaning', 'maintenance']),
        text: z.string().trim().min(1).max(140),
      }).strict(),
    },
    handler: async (request) => {
      try {
        const receipt = await createNotificationChannel().send(request.body);
        return { status: receipt.status, target: request.body.target };
      } catch {
        throw Errors.serviceUnavailable('WhatsApp test delivery failed; check sender readiness.');
      }
    },
  });
}
