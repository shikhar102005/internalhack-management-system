import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAnon } from '../../lib/supabase.js';
import { Errors } from '../../lib/errors.js';
import { createRequireAuth } from '../../plugins/auth.js';

/**
 * Registers Supabase Auth proxy endpoints and profile management routes.
 */
export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'POST',
    url: '/api/v1/auth/signup',
    schema: {
      tags: ['Auth'],
      summary: 'Register a student account via Supabase Auth and initialize profile',
      security: [],
      body: z.object({
        email: z.string().email(),
        password: z.string().min(8),
        fullName: z.string().min(2),
        regNo: z.string().min(5).max(20).optional(),
      }),
    },
    handler: async (request, reply) => {
      const supabase = getSupabaseAnon();
      const { email, password, fullName, regNo } = request.body;

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });

      if (error || !data.user) {
        throw Errors.badRequest(error?.message ?? 'Failed to register user in Supabase Auth');
      }

      const prisma = getPrisma();
      const profile = await prisma.userProfile.upsert({
        where: { supabaseUserId: data.user.id },
        update: { fullName, ...(regNo ? { regNo } : {}) },
        create: {
          supabaseUserId: data.user.id,
          vitEmail: email,
          fullName,
          regNo: regNo ?? null,
          role: 'STUDENT',
        },
      });

      reply.code(201);
      return {
        user: profile,
        session: data.session
          ? {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
              expiresAt: data.session.expires_at,
            }
          : null,
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/auth/login',
    schema: {
      tags: ['Auth'],
      summary: 'Sign in via Supabase Auth email/password and obtain JWT session',
      security: [],
      body: z.object({
        email: z.string().email(),
        password: z.string().min(1),
      }),
    },
    handler: async (request) => {
      const supabase = getSupabaseAnon();
      const { email, password } = request.body;

      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.user || !data.session) {
        throw Errors.unauthorized(error?.message ?? 'Invalid email or password');
      }

      const prisma = getPrisma();
      const fullName =
        typeof data.user.user_metadata?.full_name === 'string'
          ? data.user.user_metadata.full_name
          : email.split('@')[0] ?? 'VIT Student';

      const profile = await prisma.userProfile.upsert({
        where: { supabaseUserId: data.user.id },
        update: {},
        create: {
          supabaseUserId: data.user.id,
          vitEmail: data.user.email ?? email,
          fullName,
          role: 'STUDENT',
        },
      });

      return {
        user: profile,
        session: {
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
          expiresAt: data.session.expires_at,
        },
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/auth/refresh',
    schema: {
      tags: ['Auth'],
      summary: 'Refresh Supabase Auth access token',
      security: [],
      body: z.object({ refreshToken: z.string().min(1) }),
    },
    handler: async (request) => {
      const supabase = getSupabaseAnon();
      const { data, error } = await supabase.auth.refreshSession({
        refresh_token: request.body.refreshToken,
      });
      if (error || !data.session) {
        throw Errors.unauthorized(error?.message ?? 'Invalid refresh token');
      }
      return {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/auth/me',
    preHandler: [requireAuth],
    schema: {
      tags: ['Auth'],
      summary: 'Get authenticated student profile & role',
    },
    handler: async (request) => ({ user: request.currentUser }),
  });

  typed.route({
    method: 'PATCH',
    url: '/api/v1/auth/me',
    preHandler: [requireAuth],
    schema: {
      tags: ['Auth'],
      summary: 'Update personal academic/autofill profile details',
      body: z.object({
        fullName: z.string().min(2).optional(),
        phone: z.string().min(7).max(20).optional(),
        regNo: z.string().min(5).max(20).optional(),
        branch: z.string().optional(),
        semester: z.number().int().min(1).max(12).optional(),
        hostelBlock: z.string().optional(),
        roomNumber: z.string().optional(),
        autofillData: z.record(z.string(), z.unknown()).optional(),
      }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const current = request.currentUser!;
      const existingAutofill =
        typeof current.autofillData === 'object' && current.autofillData !== null
          ? (current.autofillData as Record<string, unknown>)
          : {};

      const updated = await prisma.userProfile.update({
        where: { id: current.id },
        data: {
          ...(request.body.fullName !== undefined ? { fullName: request.body.fullName } : {}),
          ...(request.body.phone !== undefined ? { phone: request.body.phone } : {}),
          ...(request.body.regNo !== undefined ? { regNo: request.body.regNo } : {}),
          ...(request.body.branch !== undefined ? { branch: request.body.branch } : {}),
          ...(request.body.semester !== undefined ? { semester: request.body.semester } : {}),
          ...(request.body.hostelBlock !== undefined ? { hostelBlock: request.body.hostelBlock } : {}),
          ...(request.body.roomNumber !== undefined ? { roomNumber: request.body.roomNumber } : {}),
          ...(request.body.autofillData !== undefined
            ? { autofillData: { ...existingAutofill, ...request.body.autofillData } as object }
            : {}),
        },
      });
      return { user: updated };
    },
  });
}
