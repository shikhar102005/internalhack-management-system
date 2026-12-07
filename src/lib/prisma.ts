import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config/env.js';

let prismaInstance: PrismaClient | null = null;
let poolInstance: pg.Pool | null = null;

/**
 * Returns a singleton Prisma 7 client backed by @prisma/adapter-pg.
 */
export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    poolInstance = new pg.Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
    });
    const adapter = new PrismaPg(poolInstance);
    prismaInstance = new PrismaClient({ adapter });
  }
  return prismaInstance;
}

/**
 * Cleanly closes Prisma and underlying PostgreSQL connection pool.
 */
export async function disconnectPrisma(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}
