import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import type { UserProfile, UserRole } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';
import { getPrisma } from '../lib/prisma.js';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser: UserProfile | null;
  }
}

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedJwksUrl = '';

function getJwksClient(supabaseUrl: string): ReturnType<typeof createRemoteJWKSet> {
  const jwksUrl = `${supabaseUrl.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`;
  if (!cachedJwks || cachedJwksUrl !== jwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }
  return cachedJwks;
}

export interface VerifiedTokenClaims {
  sub: string;
  email?: string;
  fullName?: string;
}

/**
 * Parses comma-separated allowed VIT email domains (normalized lowercase without leading '@').
 */
export function getAllowedCampusDomains(): string[] {
  return env.ALLOWED_VIT_EMAIL_DOMAINS.split(',')
    .map((domain) => domain.trim().toLowerCase().replace(/^@+/, ''))
    .filter(Boolean);
}

/**
 * Checks whether an email address belongs to one of the configured VIT domains.
 */
export function isAllowedCampusEmail(
  email: string,
  allowedDomains: readonly string[] = getAllowedCampusDomains()
): boolean {
  const normalized = email.trim().toLowerCase();
  const parts = normalized.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return false;
  }
  return allowedDomains.includes(parts[1]);
}

/**
 * Enforces optional VIT-only domain restriction when `RESTRICT_TO_VIT_DOMAINS=true`.
 */
export function assertAllowedCampusEmail(email: string | undefined | null): void {
  if (!env.RESTRICT_TO_VIT_DOMAINS) {
    return;
  }
  const allowedDomains = getAllowedCampusDomains();
  if (!email || !isAllowedCampusEmail(email, allowedDomains)) {
    throw Errors.forbidden(
      `Only VIT accounts (${allowedDomains.map((d) => `@${d}`).join(', ')}) are allowed to sign in.`
    );
  }
}

/**
 * Verifies a Supabase JWT supporting both modern ES256/RS256 JWKS and legacy HS256 secrets.
 */
export async function verifySupabaseJwt(token: string): Promise<VerifiedTokenClaims> {
  const header = decodeProtectedHeader(token);
  const issuer = `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1`;
  let payload: JWTPayload;

  if (header.alg === 'ES256' || header.alg === 'RS256') {
    const jwks = getJwksClient(env.SUPABASE_URL);
    const result = await jwtVerify(token, jwks, {
      issuer,
      audience: 'authenticated',
    });
    payload = result.payload;
  } else if (header.alg === 'HS256') {
    if (!env.SUPABASE_JWT_SECRET) {
      throw Errors.unauthorized('HS256 token received, but SUPABASE_JWT_SECRET is not set.');
    }
    const secret = new TextEncoder().encode(env.SUPABASE_JWT_SECRET);
    const result = await jwtVerify(token, secret, {
      issuer,
      audience: 'authenticated',
    });
    payload = result.payload;
  } else {
    throw Errors.unauthorized(`Unsupported JWT algorithm: ${String(header.alg)}`);
  }

  if (!payload.sub) {
    throw Errors.unauthorized('Token missing subject (sub) claim.');
  }

  const metadata = (payload.user_metadata as Record<string, unknown> | undefined) ?? {};
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    fullName: typeof metadata.full_name === 'string' ? metadata.full_name : undefined,
  };
}

/**
 * Custom token verifier hook that can be overridden in tests without touching production logic.
 */
export type TokenVerifier = (token: string) => Promise<VerifiedTokenClaims>;

/**
 * Registers `currentUser` request decoration on the Fastify instance.
 */
export function registerAuthDecoration(app: FastifyInstance): void {
  app.decorateRequest('currentUser', null);
}

/**
 * Resolves a request user profile from Authorization Bearer token (or local dev bypass if enabled).
 */
export async function resolveUserFromRequest(
  request: FastifyRequest,
  verifier: TokenVerifier = verifySupabaseJwt
): Promise<UserProfile | null> {
  const prisma = getPrisma();

  if (env.DEV_AUTH_BYPASS && env.NODE_ENV !== 'production') {
    const devUserId = request.headers['x-dev-user-id'];
    const devEmail = request.headers['x-dev-email'];
    if (typeof devUserId === 'string' && devUserId.trim()) {
      const found = await prisma.userProfile.findUnique({ where: { id: devUserId.trim() } });
      if (found) return found;
    }
    if (typeof devEmail === 'string' && devEmail.trim()) {
      const found = await prisma.userProfile.findUnique({ where: { vitEmail: devEmail.trim() } });
      if (found) return found;
    }
  }

  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return null;
  }

  let claims: VerifiedTokenClaims;
  try {
    claims = await verifier(token);
  } catch (err) {
    if (err instanceof Error && err.name === 'AppError') throw err;
    throw Errors.unauthorized('Invalid or expired authentication token');
  }

  const email = claims.email ?? `${claims.sub}@vitstudent.ac.in`;
  assertAllowedCampusEmail(claims.email);
  const existing = await prisma.userProfile.findUnique({
    where: { supabaseUserId: claims.sub },
  });
  if (existing) {
    return existing;
  }

  return prisma.userProfile.upsert({
    where: { vitEmail: email },
    update: { supabaseUserId: claims.sub },
    create: {
      supabaseUserId: claims.sub,
      vitEmail: email,
      fullName: claims.fullName ?? email.split('@')[0] ?? 'VIT Student',
      role: 'STUDENT',
    },
  });
}

/**
 * Fastify preHandler guard requiring an authenticated user.
 */
export function createRequireAuth(verifier: TokenVerifier = verifySupabaseJwt) {
  return async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const user = await resolveUserFromRequest(request, verifier);
    if (!user) {
      throw Errors.unauthorized('Missing or invalid Bearer token');
    }
    request.currentUser = user;
  };
}

/**
 * Fastify preHandler guard attaching `currentUser` if Bearer token is present, without failing guests.
 */
export function createOptionalAuth(verifier: TokenVerifier = verifySupabaseJwt) {
  return async function optionalAuth(request: FastifyRequest): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader && !(env.DEV_AUTH_BYPASS && env.NODE_ENV !== 'production')) {
      request.currentUser = null;
      return;
    }
    try {
      request.currentUser = await resolveUserFromRequest(request, verifier);
    } catch {
      request.currentUser = null;
    }
  };
}

/**
 * Fastify preHandler guard enforcing RBAC roles.
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return async function checkRole(request: FastifyRequest): Promise<void> {
    if (!request.currentUser) {
      throw Errors.unauthorized();
    }
    if (!allowedRoles.includes(request.currentUser.role)) {
      throw Errors.forbidden(
        `Action requires one of roles: ${allowedRoles.join(', ')}`
      );
    }
  };
}
