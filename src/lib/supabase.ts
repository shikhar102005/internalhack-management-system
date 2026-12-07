import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';
import { Errors } from './errors.js';

let anonClient: SupabaseClient | null = null;
let adminClient: SupabaseClient | null = null;

/**
 * Public/anon Supabase client used for auth proxy operations (signup/login/refresh).
 */
export function getSupabaseAnon(): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || env.SUPABASE_URL.includes('example.supabase.co')) {
    throw Errors.serviceUnavailable(
      'Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.'
    );
  }
  if (!anonClient) {
    anonClient = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return anonClient;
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
    });
  }
  return adminClient;
}
