import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerUtilitiesRoutes } from '../../src/modules/utilities/utilities.routes.js';
import { registerErrorHandler } from '../../src/plugins/error-handler.js';

const prisma = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  lostFoundItem: { findUnique: vi.fn() },
  lostFoundMatch: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  marketplaceItem: { findUnique: vi.fn() },
  collaboratorPost: { findUnique: vi.fn() },
  collaboratorInterest: { findUnique: vi.fn(), create: vi.fn() },
  notification: { findFirst: vi.fn(), create: vi.fn() },
  notificationPreference: { findUnique: vi.fn() },
}));

vi.mock('../../src/lib/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('../../src/plugins/auth.js', async () => {
  const { Errors } = await import('../../src/lib/errors.js');

  function identify(request: import('fastify').FastifyRequest) {
    const id = request.headers.authorization?.replace('Bearer ', '');
    request.currentUser = id ? {
      id, fullName: 'Test Student', vitEmail: 'test@vitstudent.ac.in',
    } as NonNullable<typeof request.currentUser> : null;
  }

  return {
    createOptionalAuth: () => async (request: import('fastify').FastifyRequest) => identify(request),
    createRequireAuth: () => async (request: import('fastify').FastifyRequest) => {
      identify(request);
      if (!request.currentUser) throw Errors.unauthorized();
    },
  };
});

const api = '/api/v1/utilities';
const id = '24e2f702-f3b1-431f-9ec6-d31d331d8a56';
const headers = { authorization: 'Bearer student' };

describe('Student Utilities API', () => {
  const app = Fastify();

  beforeAll(async () => {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    registerErrorHandler(app);
    await registerUtilitiesRoutes(app);
    await app.ready();
  });
  afterAll(async () => app.close());

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
  });

  it('restricts match details to the owner of the report', async () => {
    prisma.lostFoundItem.findUnique.mockResolvedValue({ reporterId: 'peer' });
    const result = await app.inject({ url: `${api}/lost-found/${id}/matches`, headers });
    expect(result.statusCode).toBe(403);
    expect(prisma.lostFoundMatch.findMany).not.toHaveBeenCalled();
  });

  it('does not let stale competing updates reverse a confirmed match', async () => {
    prisma.lostFoundMatch.findUnique.mockResolvedValue({
      id, status: 'CONFIRMED', lostItem: { reporterId: 'student' }, foundItem: { reporterId: 'peer' },
    });
    const result = await app.inject({
      method: 'PATCH', url: `${api}/lost-found/matches/${id}`, headers, payload: { status: 'DISMISSED' },
    });
    expect(result.statusCode).toBe(409);
    expect(prisma.lostFoundMatch.update).not.toHaveBeenCalled();
  });

  it('does not create another seller alert for a duplicate inquiry', async () => {
    prisma.marketplaceItem.findUnique.mockResolvedValue({ id, sellerId: 'peer', status: 'AVAILABLE' });
    prisma.notification.findFirst.mockResolvedValue({ id: 'existing-alert' });
    const result = await app.inject({
      method: 'POST', url: `${api}/marketplace/${id}/inquire`, headers, payload: { message: 'Is it available?' },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ sent: true, alreadySent: true });
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('delivers a private contact alert to a Lost & Found reporter and prevents duplicates', async () => {
    prisma.lostFoundItem.findUnique.mockResolvedValue({
      id, title: 'JBL Live Pro 2 TWS', reporterId: 'peer', status: 'OPEN',
    });
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    prisma.notification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'existing-alert' });
    prisma.notification.create.mockResolvedValue({
      id: 'alert-1', userId: 'peer', surface: 'IN_APP',
    });

    const first = await app.inject({
      method: 'POST', url: `${api}/lost-found/${id}/contact`, headers, payload: { message: 'Found near TT.' },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ sent: true, alreadySent: false });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);

    const second = await app.inject({
      method: 'POST', url: `${api}/lost-found/${id}/contact`, headers, payload: { message: 'Found near TT.' },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ sent: true, alreadySent: true });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
  });

  it('returns an existing application even after the author closes the post', async () => {
    const interest = { id: 'existing', postId: id, userId: 'student', message: 'I can help.' };
    prisma.collaboratorPost.findUnique.mockResolvedValue({ id, authorId: 'peer', isOpen: false });
    prisma.collaboratorInterest.findUnique.mockResolvedValue(interest);
    const result = await app.inject({
      method: 'POST', url: `${api}/collaborators/${id}/interest`, headers, payload: { message: interest.message },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ interest });
    expect(prisma.collaboratorInterest.create).not.toHaveBeenCalled();
  });
});
