import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/prisma.js', () => ({ getPrisma: () => ({ $queryRaw: queryRaw }) }));

describe('Database readiness', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { buildApp } = await import('../../src/app.js');
    app = await buildApp({ logger: false, startHostelWorker: false });
    await app.ready();
  });

  afterAll(async () => app.close());

  it('reports the checked modules ready after the database query succeeds', async () => {
    const modules = { academics: true, utilities: true, vtop: true, hostel: true };
    queryRaw.mockResolvedValueOnce([modules]);
    const reply = await app.inject('/health/db');
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.json()).toEqual({ status: 'ok', modules });
  });

  it('recognizes a reachable database without the full schema', async () => {
    const modules = { academics: true, utilities: true, vtop: false, hostel: false };
    queryRaw.mockResolvedValueOnce([modules]);
    const reply = await app.inject('/health/db');
    expect(reply.statusCode).toBe(503);
    expect(reply.json()).toEqual({ status: 'schema_missing', modules });
  });

  it('reports an unavailable database and keeps process health independent', async () => {
    queryRaw.mockRejectedValueOnce(new Error('Internal connection details'));
    const reply = await app.inject('/health/db');
    expect(reply.statusCode).toBe(503);
    expect(reply.json()).toEqual({ status: 'unavailable' });
    expect((await app.inject('/health')).statusCode).toBe(200);
  });
});
