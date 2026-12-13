import type { FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

/**
 * Registers centralized error handling for AppError, Zod validation errors, and Prisma errors.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      });
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: error.validation,
        },
      });
    }

    // Handle Prisma known constraint errors without tying strictly to runtime class identity
    const maybeCode = (error as { code?: string }).code;
    if (maybeCode === 'P2002') {
      return reply.status(409).send({
        error: {
          code: 'UNIQUE_CONSTRAINT',
          message: 'A record with this unique identifier already exists.',
        },
      });
    }
    if (maybeCode === 'P2025') {
      return reply.status(404).send({
        error: {
          code: 'NOT_FOUND',
          message: 'Requested record was not found.',
        },
      });
    }

    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({
        route: request.routeOptions.url,
        code: maybeCode,
        name: error instanceof Error ? error.name : undefined,
      }, 'Request failed');
    }

    return reply.status(statusCode).send({
      error: {
        code: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR',
        message:
          statusCode >= 500 && env.NODE_ENV === 'production'
            ? 'An unexpected error occurred'
            : error instanceof Error
              ? error.message
              : 'Request failed',
      },
    });
  });
}
