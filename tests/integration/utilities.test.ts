import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerUtilitiesRoutes } from '../../src/modules/utilities/utilities.routes.js';
import { registerErrorHandler } from '../../src/plugins/error-handler.js';

const prisma = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  lostFoundItem: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
  lostFoundMatch: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), upsert: vi.fn() },
  marketplaceItem: { findUnique: vi.fn() },
  collaboratorPost: { findUnique: vi.fn() },
  collaboratorInterest: { findUnique: vi.fn(), create: vi.fn() },
  notification: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
  notificationPreference: { findUnique: vi.fn() },
}));

const storage = vi.hoisted(() => ({
  info: vi.fn(), createSignedUrl: vi.fn(), remove: vi.fn(), createSignedUploadUrl: vi.fn(),
}));

vi.mock('../../src/lib/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('../../src/lib/supabase.js', () => ({ getSupabaseAdmin: () => ({ storage: { from: () => storage } }) }));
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
const matchId = 'dea454bd-6077-406a-bc00-d1581445dd74';
const photoPath = 'lost-found/student/uploaded-photo.jpg';
const number = '+12025550101';
const reportInput = { kind: 'LOST', title: 'Blue notebook', description: 'Blue notebook with grid paper', category: 'BOOKS', reporterPhone: number };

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

  it('shares both sides of a match conversation, including prior claims, only with the matched reporters', async () => {
    const otherId = '24e2f702-f3b1-431f-9ec6-d31d331d8a57';
    const lostItem = { id, reporterId: 'student', title: 'Lost notebook' };
    const foundItem = { id: otherId, reporterId: 'peer', title: 'Found notebook' };
    const match = { id: matchId, status: 'PENDING', lostItem, foundItem };
    const route = `${api}/lost-found/matches/${matchId}/contact`;
    const peer = { authorization: 'Bearer peer' };
    const requestId = 'dea454bd-6077-406a-bc00-d1581445dd75';
    const messages: Array<{ id: string; userId: string; body: string; payload: Record<string, string> }> = [{
      id: 'legacy', userId: 'student', body: 'Test Reporter: Is this yours?\nReply to: peer@vitstudent.ac.in',
      payload: { itemId: id, senderId: 'peer' },
    }, {
      id: 'unrelated', userId: 'student', body: 'Another student: My own claim.\nReply to: other@vitstudent.ac.in',
      payload: { itemId: id, senderId: 'unrelated-user' },
    }];
    prisma.lostFoundMatch.findUnique.mockResolvedValue(match);
    prisma.lostFoundMatch.findMany.mockResolvedValue([match]);
    prisma.notification.create.mockImplementation(({ data }) => {
      const alert = { ...data, id: String(messages.length) };
      messages.push(alert);
      return alert;
    });
    prisma.notification.findMany.mockImplementation(() => messages);
    prisma.notification.findFirst.mockImplementation(() => messages.find(({ payload }) => payload.requestId === requestId));

    const send = (authorization: typeof headers, message: string, clientId?: string) =>
      app.inject({ method: 'POST', url: route, headers: authorization, payload: { message, requestId: clientId } });
    expect((await send(headers, 'Yes. It has a blue cover.', requestId)).statusCode).toBe(201);
    expect((await send(headers, 'Yes. It has a blue cover.', requestId)).statusCode).toBe(200);
    expect((await send(peer, 'I can bring it to the library.')).statusCode).toBe(201);
    expect((await send(headers, 'See you there.')).statusCode).toBe(201);
    expect((await send({ authorization: 'Bearer outsider' }, 'Should be forbidden')).statusCode).toBe(403);

    for (const [report, authorization] of [[lostItem, headers], [foundItem, peer]] as const) {
      prisma.lostFoundItem.findUnique.mockResolvedValueOnce(report);
      const result = await app.inject({ url: `${api}/lost-found/${report.id}/matches`, headers: authorization });
      expect(result.statusCode).toBe(200);
      expect(result.headers['cache-control']).toBe('private, no-store');
      expect(result.json().matches[0].messages.map(({ senderId, senderName, senderEmail, message }: Record<string, string>) =>
        [senderId, senderName, senderEmail, message])).toEqual([
        ['peer', 'Test Reporter', 'peer@vitstudent.ac.in', 'Is this yours?'],
        ['student', 'Test Student', 'test@vitstudent.ac.in', 'Yes. It has a blue cover.'],
        ['peer', 'Test Student', 'test@vitstudent.ac.in', 'I can bring it to the library.'],
        ['student', 'Test Student', 'test@vitstudent.ac.in', 'See you there.'],
      ]);
    }
    expect(prisma.notification.create).toHaveBeenCalledTimes(3);
  });

  it('attaches an uploaded photo and saves a private alert for each reporter when a match is found', async () => {
    const item = { ...reportInput, id, reporterId: 'student', status: 'OPEN', imageUrl: photoPath, occurredAt: new Date() };
    prisma.lostFoundItem.create.mockResolvedValue(item);
    prisma.lostFoundItem.findMany.mockResolvedValue([{ ...item, kind: 'FOUND', reporterId: 'peer', id: 'peer-report' }]);
    prisma.lostFoundMatch.upsert.mockResolvedValue({ id: matchId });
    prisma.notification.create.mockResolvedValue({ surface: 'IN_MODULE' });
    storage.info.mockResolvedValue({ data: { contentType: 'image/jpeg', size: 200 } });
    storage.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.example/signed-photo' } });

    const result = await app.inject({ method: 'POST', url: api + '/lost-found', headers, payload: { ...reportInput, imagePath: photoPath } });
    expect(result.statusCode).toBe(201);
    expect(result.json().item).toMatchObject({ status: 'MATCHED', imageUrl: `${api}/lost-found/${id}/photo`, hasContactPhone: true });
    expect(result.body).not.toContain(number);
    expect(prisma.lostFoundItem.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ imageUrl: photoPath }),
    }));
    expect(prisma.notification.create.mock.calls.map(([{ data }]) => [data.userId, data.eventType, data.payload.matchId]))
      .toEqual([['student', 'LOST_FOUND_MATCH', matchId], ['peer', 'LOST_FOUND_MATCH', matchId]]);

    prisma.lostFoundItem.findUnique.mockResolvedValue(item);
    const image = await app.inject({ url: `${api}/lost-found/${id}/photo` });
    expect(image.statusCode).toBe(302);
    expect(image.headers.location).toBe('https://storage.example/signed-photo');
  });

  it('requires a valid phone on new reports', async () => {
    for (const reporterPhone of [undefined, 'abc', '123']) {
      const response = await app.inject({
        method: 'POST', url: api + '/lost-found', headers, payload: { ...reportInput, reporterPhone },
      });
      expect(response.statusCode).toBe(400);
    }
    expect(prisma.lostFoundItem.create).not.toHaveBeenCalled();
  });

  it('keeps the number out of the feed and only provides it on the signed-in copy endpoint', async () => {
    prisma.lostFoundItem.findMany.mockResolvedValue([{
      ...reportInput, id, reporterId: 'peer', status: 'OPEN', imageUrl: null, _count: { lostMatches: 0, foundMatches: 0 },
    }]);
    const feed = await app.inject({ url: api + '/lost-found' });
    expect(feed.json().items[0]).toMatchObject({ hasContactPhone: true });
    expect(feed.body).not.toContain(number);

    const url = `${api}/lost-found/${id}/phone`;
    expect((await app.inject({ url })).statusCode).toBe(401);
    prisma.lostFoundItem.findUnique.mockResolvedValueOnce({ reporterPhone: number, status: 'OPEN' });
    const copy = await app.inject({ url, headers });
    expect(copy.json()).toEqual({ phone: number });
    expect(copy.headers['cache-control']).toBe('private, no-store');
    prisma.lostFoundItem.findUnique.mockResolvedValueOnce({ reporterPhone: number, status: 'RESOLVED' });
    expect((await app.inject({ url, headers })).statusCode).toBe(404);
  });

  it('lets the owner add a number to an existing report without returning the number', async () => {
    prisma.lostFoundItem.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    const url = `${api}/lost-found/${id}/phone`;
    const request = { method: 'PATCH' as const, url, payload: { reporterPhone: '+1 (202) 555-0101' } };
    expect((await app.inject({ ...request, headers: { authorization: 'Bearer peer' } })).statusCode).toBe(404);
    const updated = await app.inject({ ...request, headers });
    expect(updated.json()).toEqual({ hasContactPhone: true });
    expect(prisma.lostFoundItem.updateMany).toHaveBeenLastCalledWith({
      where: { id, reporterId: 'student', status: { in: ['OPEN', 'MATCHED'] } },
      data: { reporterPhone: number },
    });
  });

  it('rejects a photo path owned by another student', async () => {
    const result = await app.inject({
      method: 'POST', url: api + '/lost-found', headers, payload: { ...reportInput, imagePath: 'lost-found/peer/phone.jpg' },
    });
    expect(result.statusCode).toBe(400);
    expect(storage.info).not.toHaveBeenCalled();
    expect(prisma.lostFoundItem.create).not.toHaveBeenCalled();
  });

  it('filters an alert link to the signed-in student’s report in the match', async () => {
    prisma.lostFoundItem.findMany.mockResolvedValue([]);
    const result = await app.inject({ url: `${api}/lost-found?match=${matchId}`, headers });
    expect(result.statusCode).toBe(200);
    expect(prisma.lostFoundItem.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        reporterId: 'student',
        OR: [{ lostMatches: { some: { id: matchId } } }, { foundMatches: { some: { id: matchId } } }],
      }),
    }));
  });

  it('opens a public Lost & Found post from a landing notification', async () => {
    prisma.lostFoundItem.findMany.mockResolvedValue([]);
    const result = await app.inject({ url: `${api}/lost-found?post=${id}`, headers });
    expect(result.statusCode).toBe(200);
    expect(prisma.lostFoundItem.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id, reporterId: undefined }),
    }));
  });

  it('only lets the reporter remove a resolved report and removes its upload', async () => {
    const url = `${api}/lost-found/${id}`;
    const photoReport = { id, reporterId: 'student', status: 'RESOLVED', imageUrl: photoPath };
    prisma.lostFoundItem.findUnique
      .mockResolvedValueOnce({ ...photoReport, reporterId: 'peer' })
      .mockResolvedValueOnce({ ...photoReport, status: 'OPEN' })
      .mockResolvedValueOnce(photoReport);
    prisma.lostFoundItem.delete.mockResolvedValue(photoReport);
    storage.remove.mockResolvedValue({ error: null });
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(409);
    expect(prisma.lostFoundItem.delete).not.toHaveBeenCalled();

    const removed = await app.inject({ method: 'DELETE', url, headers });
    expect(removed.json()).toEqual({ removed: true });
    expect(prisma.lostFoundItem.delete).toHaveBeenCalledOnce();
    expect(storage.remove).toHaveBeenCalledWith([photoPath]);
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
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'peer', eventType: 'LOST_FOUND_CONTACT',
        body: 'Test Student: Found near TT.\nReply to: test@vitstudent.ac.in',
        payload: { itemId: id, senderId: 'student' },
      }),
    });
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
