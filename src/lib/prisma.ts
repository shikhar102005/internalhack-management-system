import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config/env.js';

let prismaInstance: PrismaClient | null = null;

/**
 * Returns a singleton Prisma 7 client backed by @prisma/adapter-pg.
 */
export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    const adapter = new PrismaPg({
      connectionString: env.DATABASE_URL,
      max: env.DB_POOL_MAX,
      connectionTimeoutMillis: 5_000,
      statement_timeout: env.DB_STATEMENT_TIMEOUT_MS,
    });
    prismaInstance = new PrismaClient({ adapter });
  }
  return prismaInstance;
}

/**
 * Cleanly closes Prisma and underlying PostgreSQL connection pool.
 */
export async function disconnectPrisma(): Promise<void> {
  const client = prismaInstance;
  prismaInstance = null;
  await client?.$disconnect();
}
