import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';
import { Errors } from './errors.js';

let adminClient: SupabaseClient | null = null;

const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(8_000);
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
};

/**
 * Public/anon Supabase client used for auth proxy operations (signup/login/refresh).
 */
export function getSupabaseAnon(): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || env.SUPABASE_URL.includes('example.supabase.co')) {
    throw Errors.serviceUnavailable(
      'Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.'
    );
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchWithTimeout },
  });
}

/**
 * Service-role Supabase client used for generating signed Storage URLs.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (
    !env.SUPABASE_URL ||
    !env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_URL.includes('example.supabase.co')
  ) {
    throw Errors.serviceUnavailable(
      'Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.'
    );
  }
  if (!adminClient) {
    adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchWithTimeout },
    });
  }
  return adminClient;
}
