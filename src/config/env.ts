import 'dotenv/config';
import { z } from 'zod';

const whatsappInvite = z.url().refine((value) => {
  const url = new URL(value);
  return url.origin === 'https://chat.whatsapp.com' && !url.username && !url.password &&
    /^\/[a-zA-Z0-9]+\/?$/.test(url.pathname);
}, 'Use a WhatsApp group invite link.');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .default('postgresql://postgres:postgres@localhost:5432/postgres'),
  DIRECT_URL: z.string().optional(),
  SUPABASE_URL: z.string().default('https://example.supabase.co'),
  SUPABASE_ANON_KEY: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),
  SUPABASE_JWT_SECRET: z.string().default(''),
  SUPABASE_STORAGE_BUCKET: z.string().default('campus-media'),
  WHATSAPP_SENDER_URL: z.string().url().optional(),
  WHATSAPP_SENDER_SECRET: z.string().trim().optional(),
  HOSTEL_WHATSAPP_OPERATOR_ID: z.uuid().optional(),
  HOSTEL_CLEANING_INVITE_URL: whatsappInvite.optional(),
  HOSTEL_MAINTENANCE_INVITE_URL: whatsappInvite.optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).optional(),
  HTTP_MAX_IN_FLIGHT: z.coerce.number().int().min(16).max(1_024).default(128),
  HOSTEL_TEST_UI_ENABLED: z
    .string()
    .default('false')
    .transform((value) => value.toLowerCase() === 'true'),
  LAUNDRY_WEBHOOK_SECRET: z.string().trim().optional(),
  RESTRICT_TO_VIT_DOMAINS: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
  ALLOWED_VIT_EMAIL_DOMAINS: z
    .string()
    .default('vitstudent.ac.in,vit.ac.in'),
  DEV_AUTH_BYPASS: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
  VTOP_CREDENTIALS_SECRET: z.string().trim().transform(value => value || undefined)
    .pipe(z.string().min(8).optional()).optional(),
  APP_REVISION: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/).optional(),
  GOOGLE_MAPS_API_KEY: z.string().trim().optional(),
}).superRefine((config, context) => {
  if (config.NODE_ENV !== 'production') return;

  if (!config.WHATSAPP_SENDER_URL) {
    context.addIssue({
      code: 'custom',
      path: ['WHATSAPP_SENDER_URL'],
      message: 'Required in production',
    });
  }
  if (!config.WHATSAPP_SENDER_SECRET || config.WHATSAPP_SENDER_SECRET.length < 32) {
    context.addIssue({
      code: 'custom',
      path: ['WHATSAPP_SENDER_SECRET'],
      message: 'A secret of at least 32 characters is required in production',
    });
  }
  if (config.LAUNDRY_WEBHOOK_SECRET && config.LAUNDRY_WEBHOOK_SECRET.length < 32) {
    context.addIssue({
      code: 'custom',
      path: ['LAUNDRY_WEBHOOK_SECRET'],
      message: 'Use at least 32 characters when enabling the webhook in production',
    });
  }
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Parse and validate runtime environment configuration.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  return envSchema.parse(source);
}

export const env: AppEnv = loadEnv();
