import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';
import { lostFoundPostedEvent } from '../../../shared/notification-events.js';
import {
  getRankedNotifications,
  getUserNotificationPreferences,
  notificationBus,
} from './notification.service.js';

const platformModuleEnum = z.enum([
  'NAVIGATION',
  'DINING',
  'UTILITIES',
  'ACADEMICS',
  'TRANSPORT',
  'EVENTS',
  'SERVICES',
  'INTEGRATION',
]);

/**
 * Registers 2-tier Smart Notification Center, preferences, and real-time SSE stream routes.
 */
export async function registerNotificationRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/notifications',
    preHandler: [requireAuth],
    schema: {
      tags: ['Notifications'],
      summary: 'List notifications ranked Tier 1 (user requirements) first, then user priorities',
      querystring: z.object({
        surface: z.enum(['HOME_PUSH', 'IN_MODULE', 'MUTED_ARCHIVE', 'ALL']).default('ALL'),
        module: platformModuleEnum.optional(),
        unreadOnly: z
          .enum(['true', 'false'])
          .optional()
          .transform((v) => v === 'true'),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        view: z.literal('landing').optional(),
      }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const notifications = await getRankedNotifications(request.currentUser!.id, {
        surface: request.query.surface,
        module: request.query.module,
        unreadOnly: request.query.unreadOnly,
        limit: request.query.limit,
        view: request.query.view,
      });
      return { notifications };
    },
  });

  typed.route({
    method: 'PATCH',
    url: '/api/v1/notifications/:id',
    preHandler: [requireAuth],
    schema: {
      tags: ['Notifications'],
      summary: 'Mark notification read/unread or toggle important flag',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({
        isRead: z.boolean().optional(),
        isFlagged: z.boolean().optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const existing = await prisma.notification.findFirst({
        where: { id: request.params.id, userId: request.currentUser!.id },
      });
      if (!existing) {
        throw Errors.notFound('Notification');
      }
      const updated = await prisma.notification.update({
        where: { id: existing.id },
        data: {
          ...(request.body.isRead !== undefined ? { isRead: request.body.isRead } : {}),
          ...(request.body.isFlagged !== undefined ? { isFlagged: request.body.isFlagged } : {}),
        },
      });
      return { notification: updated };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/notifications/preferences',
    preHandler: [requireAuth],
    schema: {
      tags: ['Notifications'],
      summary: 'Get per-module notification priorities and mute flags',
    },
    handler: async (request) => {
      const preferences = await getUserNotificationPreferences(request.currentUser!.id);
      return { preferences };
    },
  });

  typed.route({
    method: 'PUT',
    url: '/api/v1/notifications/preferences',
    preHandler: [requireAuth],
    schema: {
      tags: ['Notifications'],
      summary: 'Update per-module notification priority rank, push toggle, or mute status',
      body: z.object({
        preferences: z
          .array(
            z.object({
              module: platformModuleEnum,
              priorityRank: z.number().int().min(1).max(20),
              isPriority: z.boolean(),
              isMuted: z.boolean(),
              pushEnabled: z.boolean().default(true),
            })
          )
          .min(1)
          .max(platformModuleEnum.options.length)
          .refine((items) => new Set(items.map(({ module }) => module)).size === items.length, {
            message: 'Each module may appear only once.',
          }),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const userId = request.currentUser!.id;
      const preferences = [...request.body.preferences].sort((a, b) => a.module.localeCompare(b.module));

      await prisma.$transaction(
        preferences.map((pref) =>
          prisma.notificationPreference.upsert({
            where: { userId_module: { userId, module: pref.module } },
            update: {
              priorityRank: pref.priorityRank,
              isPriority: pref.isPriority,
              isMuted: pref.isMuted,
              pushEnabled: pref.pushEnabled,
            },
            create: {
              userId,
              module: pref.module,
              priorityRank: pref.priorityRank,
              isPriority: pref.isPriority,
              isMuted: pref.isMuted,
              pushEnabled: pref.pushEnabled,
            },
          })
        )
      );

      const updated = await getUserNotificationPreferences(userId);
      return { preferences: updated };
    },
  });

  const activeStreams = new Set<() => void>();
  const streamsPerUser = new Map<string, number>();
  app.addHook('preClose', async () => {
    for (const close of activeStreams) close();
  });

  app.get('/api/v1/notifications/stream', { preHandler: [requireAuth], exposeHeadRoute: false }, async (request, reply) => {
    const userId = request.currentUser!.id;
    const count = streamsPerUser.get(userId) ?? 0;
    if (count >= 3) throw Errors.tooManyRequests('Too many open notification streams.');
    if (activeStreams.size >= 500) throw Errors.serviceUnavailable('Notification streams are at capacity.');

    const response = reply.raw;
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });

    const channel = `user:${userId}`;
    const close = () => {
      cleanup();
      response.end();
    };
    const cleanup = () => {
      if (!activeStreams.delete(close)) return;
      clearInterval(heartbeat);
      notificationBus.off(channel, onNotification);
      notificationBus.off(lostFoundPostedEvent, onLostFoundPosted);
      const remaining = (streamsPerUser.get(userId) ?? 1) - 1;
      if (remaining) streamsPerUser.set(userId, remaining);
      else streamsPerUser.delete(userId);
    };
    const write = (message: string) => {
      if (!response.destroyed && !response.write(message)) response.destroy();
    };
    const onNotification = (notification: unknown) => {
      write(`event: notification\ndata: ${JSON.stringify(notification)}\n\n`);
    };
    const onLostFoundPosted = () => {
      write(`event: ${lostFoundPostedEvent}\ndata: {}\n\n`);
    };
    const heartbeat = setInterval(() => write(': keepalive\n\n'), 25_000);

    activeStreams.add(close);
    streamsPerUser.set(userId, count + 1);
    response.once('close', cleanup);
    notificationBus.on(channel, onNotification);
    notificationBus.on(lostFoundPostedEvent, onLostFoundPosted);
    write(`event: connected\ndata: ${JSON.stringify({ userId })}\n\n`);
  });
}
