import 'dotenv/config';
import { z } from 'zod';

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
  LAUNDRY_WEBHOOK_SECRET: z.string().default('dev-laundry-secret'),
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
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Parse and validate runtime environment configuration.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  return envSchema.parse(source);
}

export const env: AppEnv = loadEnv();
