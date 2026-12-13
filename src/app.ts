import Fastify, { LogController, type FastifyInstance } from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from './config/env.js';
import { registerAuthDecoration } from './plugins/auth.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { registerDatabaseHealth } from './plugins/database-health.js';
import { registerSwagger } from './plugins/swagger.js';
import { registerStaticWeb } from './plugins/static-web.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerIntegrationRoutes } from './modules/integration/integration.routes.js';
import { registerNotificationRoutes } from './modules/notifications/notification.routes.js';
import { registerNavigationRoutes } from './modules/navigation/navigation.routes.js';
import { registerDiningRoutes } from './modules/dining/dining.routes.js';
import { registerUtilitiesRoutes } from './modules/utilities/utilities.routes.js';
import { registerAcademicsRoutes } from './modules/academics/academics.routes.js';
import { registerTransportRoutes } from './modules/transport/transport.routes.js';
import { registerEventsRoutes } from './modules/events/events.routes.js';
import { registerServicesRoutes } from './modules/services/services.routes.js';
import { registerHostelRoutes } from './modules/hostel/hostel.routes.js';
import { registerHostelOutboxWorker } from './modules/hostel/outbox.worker.js';

function registerRequestCapacity(app: FastifyInstance): void {
  let inFlight = 0;
  let imageScans = 0;
  app.addHook('onRequest', (request, reply, done) => {
    if (request.routeOptions.url?.startsWith('/health') || request.routeOptions.url === '/api/v1/notifications/stream') {
      return done();
    }
    const scan = request.routeOptions.url === '/api/v1/integration/ns/scan' ||
      request.routeOptions.url === '/api/v1/dining/mess-credits/usage/scan-bill';
    if (inFlight >= env.HTTP_MAX_IN_FLIGHT || (scan && imageScans >= 2)) {
      void reply.header('Retry-After', scan ? '5' : '1').code(503).send({
        error: { code: 'SERVER_BUSY', message: 'The server is busy. Try again in a moment.' },
      });
      return;
    }
    inFlight += 1;
    if (scan) imageScans += 1;
    const release = () => {
      reply.raw.off('finish', release);
      reply.raw.off('close', release);
      inFlight -= 1;
      if (scan) imageScans -= 1;
    };
    reply.raw.once('finish', release);
    reply.raw.once('close', release);
    done();
  });
}

export interface BuildAppOptions {
  logger?: boolean;
  startHostelWorker?: boolean;
}

/**
 * Constructs and configures the Fastify application with all 7 modules,
 * cross-platform auth/integration/notification services, Zod validation, and Swagger UI.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? env.NODE_ENV !== 'test',
    requestTimeout: 30_000,
    logController: new LogController({ disableRequestLogging: env.NODE_ENV === 'production' }),
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerAuthDecoration(app);
  registerErrorHandler(app);

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: false, // Allows Swagger UI inline scripts in /docs
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
  const publicCors = allowedOrigins.includes('*');
  await app.register(fastifyCors, {
    origin: publicCors ? '*' : allowedOrigins,
    credentials: !publicCors,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  });

  registerRequestCapacity(app);

  await app.register(fastifyRateLimit, {
    max: 200,
    timeWindow: '1 minute',
  });

  await registerSwagger(app);

  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.route({
    method: 'GET',
    url: '/health',
    schema: {
      tags: ['System'],
      summary: 'Service health check',
      security: [],
      response: {
        200: z.object({
          status: z.literal('ok'),
          service: z.string(),
          timestamp: z.string(),
        }),
      },
    },
    handler: async (_request, reply) => {
      const revision = env.APP_REVISION ?? process.env.RAILWAY_GIT_COMMIT_SHA;
      if (revision) reply.header('X-App-Revision', revision);
      return {
        status: 'ok' as const,
        service: 'vit-unified-campus-platform',
        timestamp: new Date().toISOString(),
      };
    },
  });

  registerDatabaseHealth(app);

  await Promise.all([
    registerAuthRoutes(app),
    registerIntegrationRoutes(app),
    registerNotificationRoutes(app),
    registerNavigationRoutes(app),
    registerDiningRoutes(app),
    registerUtilitiesRoutes(app),
    registerAcademicsRoutes(app),
    registerTransportRoutes(app),
    registerEventsRoutes(app),
    registerServicesRoutes(app),
    registerHostelRoutes(app),
  ]);

  registerStaticWeb(app);

  if (options.startHostelWorker ?? env.NODE_ENV !== 'test') {
    registerHostelOutboxWorker(app);
  }

  return app;
}
