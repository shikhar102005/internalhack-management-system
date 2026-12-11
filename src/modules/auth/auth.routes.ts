import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import type { UserProfile } from '../../generated/prisma/client.js';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAnon } from '../../lib/supabase.js';
import {
  assertAllowedCampusEmail,
  createRequireAuth,
  getAllowedCampusDomains,
  verifySupabaseJwt,
} from '../../plugins/auth.js';

interface UpsertProfileInput {
  supabaseUserId: string;
  email: string;
  fullName: string;
  regNo?: string;
}

function profileForClient(user: UserProfile) {
  const { vtopCookiesEncrypted: _privateConnection, vtopPasswordEncrypted: _privatePassword, ...profile } = user;
  return profile;
}

async function upsertStudentProfile({
  supabaseUserId,
  email,
  fullName,
  regNo,
}: UpsertProfileInput) {
  const prisma = getPrisma();
  return prisma.userProfile.upsert({
    where: { supabaseUserId },
    update: {
      vitEmail: email,
      ...(fullName ? { fullName } : {}),
      ...(regNo ? { regNo } : {}),
    },
    create: {
      supabaseUserId,
      vitEmail: email,
      fullName: fullName || email.split('@')[0] || 'VIT Student',
      regNo: regNo ?? null,
      role: 'STUDENT',
    },
  });
}

function resolveSafeRedirectUrl(requestedRedirectTo?: string, requestHost?: string): string {
  const rawOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  const allowAnyCors = rawOrigins.includes('*');
  const corsOrigins = rawOrigins.filter((origin) => origin !== '*');
  const defaultOrigin = corsOrigins[1] ?? corsOrigins[0] ?? 'http://localhost:5173';
  const fallback = `${defaultOrigin.replace(/\/$/, '')}/dashboard/notifications`;

  if (!requestedRedirectTo) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(requestedRedirectTo);
  } catch {
    throw Errors.badRequest('Invalid OAuth redirect URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Errors.badRequest('Invalid OAuth redirect URL protocol.');
  }

  const isLocalDevOrigin =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

  const isSameRequestHost =
    Boolean(requestHost) &&
    parsed.host.toLowerCase() === requestHost!.split(',')[0]?.trim().toLowerCase() &&
    (parsed.protocol === 'https:' || isLocalDevOrigin);

  const isTrustedPreviewOrigin =
    parsed.protocol === 'https:' &&
    (/\.(app\.github\.dev|githubpreview\.dev|vercel\.app|netlify\.app|onrender\.com|up\.railway\.app|fly\.dev)$/i.test(parsed.hostname));

  const matchesCorsOrigin =
    allowAnyCors ||
    corsOrigins.some((allowed) => {
      if (allowed === parsed.origin) return true;
      if (allowed.includes('*')) {
        const escaped = allowed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '[^/]+');
        return new RegExp(`^${escaped}$`, 'i').test(parsed.origin);
      }
      return false;
    });

  if (!isLocalDevOrigin && !isSameRequestHost && !isTrustedPreviewOrigin && !matchesCorsOrigin) {
    throw Errors.badRequest('OAuth redirect origin is not permitted by CORS_ORIGIN.');
  }

  return parsed.toString();
}

/**
 * Registers Supabase Auth (Email + Google OAuth) endpoints and profile management routes.
 */
export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: '/api/v1/auth/config',
    schema: {
      tags: ['Auth'],
      summary: 'Get enabled auth providers and optional VIT email domain restriction settings',
      security: [],
      response: {
        200: z.object({
          googleEnabled: z.boolean(),
          restrictToVitDomains: z.boolean(),
          allowedDomains: z.array(z.string()),
        }),
      },
    },
    handler: async () => {
      const configured =
        Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY) &&
        !env.SUPABASE_URL.includes('example.supabase.co');
      return {
        googleEnabled: configured,
        restrictToVitDomains: env.RESTRICT_TO_VIT_DOMAINS,
        allowedDomains: getAllowedCampusDomains(),
      };
    },
  });

  typed.route({
    method: 'GET',
    url: '/api/v1/auth/google/url',
    schema: {
      tags: ['Auth'],
      summary: 'Generate Supabase Google OAuth redirect URL',
      security: [],
      querystring: z.object({
        redirectTo: z.string().url().optional(),
      }),
      response: {
        200: z.object({
          url: z.string().url(),
          restrictToVitDomains: z.boolean(),
          allowedDomains: z.array(z.string()),
        }),
      },
    },
    handler: async (request) => {
      const supabase = getSupabaseAnon();
      const forwardedHost = request.headers['x-forwarded-host'];
      const requestHost = typeof forwardedHost === 'string' ? forwardedHost : request.headers.host;
      const redirectTo = resolveSafeRedirectUrl(request.query.redirectTo, requestHost);
      const allowedDomains = getAllowedCampusDomains();
      const singleDomain =
        env.RESTRICT_TO_VIT_DOMAINS && allowedDomains.length === 1 ? allowedDomains[0] : undefined;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
            ...(singleDomain ? { hd: singleDomain } : {}),
          },
        },
      });

      if (error || !data.url) {
        throw Errors.badRequest(error?.message ?? 'Failed to create Google OAuth URL');
      }

      return {
        url: data.url,
        restrictToVitDomains: env.RESTRICT_TO_VIT_DOMAINS,
        allowedDomains,
      };
    },
  });

  typed.route({
    method: 'POST',
    url: '/api/v1/auth/session',
    schema: {
      tags: ['Auth'],
      summary: 'Verify an OAuth access token from Supabase callback and sync the student profile',
      security: [],
      body: z.object({
        accessToken: z.string().min(1),
        refreshToken: z.string().optional().default(''),
      }),
    },
    handler: async (request) => {
      let claims;
      try {
        claims = await verifySupabaseJwt(request.body.accessToken);
      } catch (err) {
        if (err instanceof Error && err.name === 'AppError') throw err;
        throw Errors.unauthorized('Invalid or expired authentication token');
      }

      assertAllowedCampusEmail(claims.email);
      const email = claims.email ?? `${claims.sub}@vitstudent.ac.in`;
      const profile = await upsertStudentProfile({
        supabaseUserId: claims.sub,
        email,
        fullName: claims.fullName ?? email.split('@')[0] ?? 'VIT Student',
      });

      return {
        user: profileForClient(profile),
        session: {
          accessToken: request.body.accessToken,
          refreshToken: request.body.refreshToken,
        },
      };
    },
  });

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
      const { email, password, fullName, regNo } = request.body;
      assertAllowedCampusEmail(email);

      const supabase = getSupabaseAnon();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });

      if (error || !data.user) {
        throw Errors.badRequest(error?.message ?? 'Failed to register user in Supabase Auth');
      }

      const profile = await upsertStudentProfile({
        supabaseUserId: data.user.id,
        email,
        fullName,
        regNo,
      });

      reply.code(201);
      return {
        user: profileForClient(profile),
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
      const { email, password } = request.body;
      assertAllowedCampusEmail(email);

      const supabase = getSupabaseAnon();
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.user || !data.session) {
        throw Errors.unauthorized(error?.message ?? 'Invalid email or password');
      }

      const resolvedEmail = data.user.email ?? email;
      assertAllowedCampusEmail(resolvedEmail);

      const fullName =
        typeof data.user.user_metadata?.full_name === 'string'
          ? data.user.user_metadata.full_name
          : resolvedEmail.split('@')[0] ?? 'VIT Student';

      const profile = await upsertStudentProfile({
        supabaseUserId: data.user.id,
        email: resolvedEmail,
        fullName,
      });

      return {
        user: profileForClient(profile),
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
    handler: async (request) => ({ user: profileForClient(request.currentUser!) }),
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
        hostelBlock: z.string().trim().min(1).max(40).optional(),
        roomNumber: z.string().trim().min(1).max(20).optional(),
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
      return { user: profileForClient(updated) };
    },
  });
}
