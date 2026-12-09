import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerEventsRoutes } from '../../src/modules/events/events.routes.js';
import { registerErrorHandler } from '../../src/plugins/error-handler.js';

const mocks = vi.hoisted(() => {
  const prisma = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    club: { findUnique: vi.fn(), findMany: vi.fn() },
    campusEvent: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    eventRegistration: { findUnique: vi.fn(), count: vi.fn(), upsert: vi.fn() },
    meetup: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    meetupParticipant: { findUnique: vi.fn(), create: vi.fn() },
  };
  return { prisma, notify: vi.fn() };
});

vi.mock('../../src/lib/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
vi.mock('../../src/modules/notifications/notification.service.js', () => ({ dispatchNotification: mocks.notify }));
vi.mock('../../src/plugins/auth.js', async (importOriginal) => {
  const auth = await importOriginal<typeof import('../../src/plugins/auth.js')>();
  const { Errors } = await import('../../src/lib/errors.js');
  function identify(request: import('fastify').FastifyRequest) {
    const role = request.headers.authorization === 'Bearer admin' ? 'CLUB_ADMIN' : 'STUDENT';
    request.currentUser = request.headers.authorization ? {
      id: 'a5fb4455-2dfe-42b6-9ce9-5decb7afe120',
      fullName: 'Test student',
      role,
    } as NonNullable<typeof request.currentUser> : null;
  }
  return {
    ...auth,
    createOptionalAuth: () => async (request: import('fastify').FastifyRequest) => identify(request),
    createRequireAuth: () => async (request: import('fastify').FastifyRequest) => {
      identify(request);
      if (!request.currentUser) throw Errors.unauthorized();
    },
  };
});

const id = '24e2f702-f3b1-431f-9ec6-d31d331d8a56';
const headers = { authorization: 'Bearer student' };
const future = new Date(Date.now() + 86_400_000);
const { prisma, notify } = mocks;

describe('Events & communities API', () => {
  const app = Fastify();
  beforeAll(async () => {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    registerErrorHandler(app);
    await registerEventsRoutes(app);
    await app.ready();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    notify.mockResolvedValue(undefined);
  });

  it('keeps participant IDs private while returning the caller’s registration status', async () => {
    const event = { id, capacity: 3, _count: { registrations: 1 } };
    prisma.campusEvent.findMany.mockResolvedValueOnce([event]).mockResolvedValueOnce([
      { ...event, registrations: [{ id: 'private-registration' }] },
    ]);
    const guest = await app.inject({ method: 'GET', url: '/api/v1/events' });
    const student = await app.inject({ method: 'GET', url: '/api/v1/events', headers });

    expect(guest.json().events).toEqual([{ ...event, registeredCount: 1, seatsRemaining: 2, isRegistered: false }]);
    expect(student.json().events).toEqual([{ ...event, registeredCount: 1, seatsRemaining: 2, isRegistered: true }]);
    expect(student.headers['cache-control']).toBe('private, no-store');
  });

  it('locks the event before checking capacity and treats an existing registration as a retry', async () => {
    const url = `/api/v1/events/${id}/register`;
    const registration = { status: 'REGISTERED' };
    prisma.campusEvent.findUnique.mockResolvedValue({ isInternalRegistration: true, endsAt: future, capacity: 1 });
    prisma.eventRegistration.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(registration);
    prisma.eventRegistration.count.mockResolvedValue(1);

    expect((await app.inject({ method: 'POST', url, headers })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url, headers })).statusCode).toBe(201);
    expect(prisma.$queryRaw).toHaveBeenCalledBefore(prisma.eventRegistration.count);
    expect(prisma.eventRegistration.upsert).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps a committed seat reservation successful if sending the alert fails', async () => {
    prisma.campusEvent.findUnique.mockResolvedValue({
      isInternalRegistration: true, endsAt: future, capacity: 1, title: 'Campus demo', venue: 'PRP',
    });
    prisma.eventRegistration.findUnique.mockResolvedValue(null);
    prisma.eventRegistration.count.mockResolvedValue(0);
    prisma.eventRegistration.upsert.mockResolvedValue({ status: 'REGISTERED' });
    notify.mockRejectedValue(new Error('Alert delivery failed'));

    const result = await app.inject({ method: 'POST', url: `/api/v1/events/${id}/register`, headers });
    expect(result.statusCode).toBe(201);
    expect(result.json()).toEqual({ registration: { status: 'REGISTERED' } });
  });

  it('requires a valid external registration link and protects club publishing', async () => {
    const payload = {
      title: 'Campus demo', description: 'A student demo day', venue: 'PRP', capacity: 20, clubId: id,
      startsAt: future.toISOString(), endsAt: new Date(+future + 3_600_000).toISOString(),
      isInternalRegistration: false,
    };
    const request = { method: 'POST' as const, url: '/api/v1/events', headers: { authorization: 'Bearer admin' } };

    expect((await app.inject({ ...request, payload })).statusCode).toBe(400);
    expect((await app.inject({ ...request, payload: { ...payload, registrationUrl: 'ftp://example.test/events' } })).statusCode).toBe(400);
    prisma.club.findUnique.mockResolvedValue({ adminUserId: 'different-user' });
    expect((await app.inject({ ...request, payload: { ...payload, registrationUrl: 'https://example.test/events' } })).statusCode).toBe(403);
    expect(prisma.campusEvent.create).not.toHaveBeenCalled();
  });

  it('allows a retry for someone already in a full meetup and rejects a new participant', async () => {
    const url = `/api/v1/events/meetups/${id}/join`;
    prisma.meetup.findUnique.mockResolvedValue({ id, meetupAt: future, maxPeople: 2, _count: { participants: 2 } });
    prisma.meetupParticipant.findUnique.mockResolvedValueOnce({ userId: 'student' }).mockResolvedValueOnce(null);

    expect((await app.inject({ method: 'POST', url, headers })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url, headers })).statusCode).toBe(409);
    expect(prisma.meetupParticipant.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
