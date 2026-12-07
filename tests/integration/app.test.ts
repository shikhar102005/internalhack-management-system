import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';

const TEST_JWT_SECRET = 'vit-campus-test-jwt-secret-at-least-32-chars';
const TEST_USER_ID = '11111111-1111-4111-8111-111111111111';
const PEER_USER_ID = '22222222-2222-4222-8222-222222222222';
const MESS_ID = '33333333-3333-4333-8333-333333333333';
const LISTING_ID = '44444444-4444-4444-8444-444444444444';
const COURSE_ID = '55555555-5555-4555-8555-555555555555';

const storedNotifications: Array<Record<string, unknown>> = [];

const mockPrisma = {
  userProfile: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  notificationPreference: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    createMany: vi.fn(),
  },
  notification: {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = {
        id: `notif-${storedNotifications.length + 1}`,
        createdAt: new Date(),
        isFlagged: false,
        isRead: false,
        ...data,
      };
      storedNotifications.push(row);
      return row;
    }),
    findMany: vi.fn(async () => storedNotifications),
  },
  mess: {
    findUnique: vi.fn(),
  },
  messCreditListing: {
    create: vi.fn(),
    findUnique: vi.fn(),
  },
  messCreditWatch: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  messCreditInquiry: {
    create: vi.fn(),
  },
  lostFoundItem: {
    create: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  lostFoundMatch: {
    upsert: vi.fn(),
  },
  timetableSlot: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  studyGroup: {
    findMany: vi.fn(),
  },
  campusFacility: {
    findMany: vi.fn(),
  },
  cabFareQueryLog: {
    create: vi.fn(),
  },
  laundryFacility: {
    findUnique: vi.fn(),
  },
};

vi.mock('../../src/lib/prisma.js', () => ({
  getPrisma: () => mockPrisma,
  disconnectPrisma: vi.fn(),
}));

async function createTestJwt(sub: string, email: string): Promise<string> {
  return new SignJWT({ email, aud: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer('https://example.supabase.co/auth/v1')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(TEST_JWT_SECRET));
}

describe('Fastify App Integration & Contracts', () => {
  let app: FastifyInstance;
  let studentToken: string;

  beforeAll(async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    process.env.LAUNDRY_WEBHOOK_SECRET = 'test-laundry-secret';

    const { env } = await import('../../src/config/env.js');
    env.SUPABASE_URL = 'https://example.supabase.co';
    env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    env.LAUNDRY_WEBHOOK_SECRET = 'test-laundry-secret';

    const { buildApp } = await import('../../src/app.js');
    app = await buildApp({ logger: false });
    await app.ready();
    studentToken = await createTestJwt('supa-student-1', 'aarav@vitstudent.ac.in');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    storedNotifications.length = 0;

    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      role: 'STUDENT',
      regNo: '23BCE1042',
    });

    mockPrisma.notificationPreference.findUnique.mockResolvedValue({
      module: 'DINING',
      priorityRank: 2,
      isPriority: true,
      isMuted: false,
      pushEnabled: true,
    });
  });

  it('returns healthy status on GET /health', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('serves OpenAPI JSON excluding removed hostel and shuttle-tracking endpoints', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    const paths = Object.keys(spec.paths ?? {});

    expect(paths).toContain('/api/v1/navigation/config');
    expect(paths).toContain('/api/v1/navigation/route');
    expect(paths).toContain('/api/v1/dining/mess-credits/listings');
    expect(paths).toContain('/api/v1/utilities/lost-found');
    expect(paths).toContain('/api/v1/academics/timetable/free-slots');
    expect(paths).toContain('/api/v1/transport/cabs/compare');
    expect(paths).toContain('/api/v1/events');
    expect(paths).toContain('/api/v1/services/laundry');
    expect(paths).toContain('/api/v1/notifications');

    expect(paths.some((p) => p.includes('hostel'))).toBe(false);
    expect(paths.some((p) => p.includes('shuttle'))).toBe(false);
  });

  it('returns canonical local campus map navigation config on GET /api/v1/navigation/config', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/navigation/config' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.mapUrl).toBe('/campus-map/index.html');
    expect(body.embedMode).toBe('iframe');
  });

  it('rejects unauthenticated access to protected endpoints with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/notifications' });
    expect(res.statusCode).toBe(401);
  });

  it('enforces RBAC role restriction on POST /api/v1/events (403 for STUDENT)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/events',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        title: 'Club Hackathon',
        description: 'Open innovation event',
        venue: 'PRP-214',
        startsAt: '2026-12-10T10:00:00.000Z',
        endsAt: '2026-12-10T14:00:00.000Z',
        capacity: 100,
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('validates transport comparison payloads and computes cab fare comparison', async () => {
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/transport/cabs/compare',
      payload: { pickup: { label: 'A', lat: 999, lng: 79 }, drop: { label: 'B', lat: 12, lng: 79 } },
    });
    expect(badRes.statusCode).toBe(400);

    mockPrisma.cabFareQueryLog.create.mockResolvedValue({ id: 'log-1' });
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/transport/cabs/compare',
      payload: {
        pickup: { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 },
        drop: { label: 'Katpadi Station', lat: 12.9718, lng: 79.1382 },
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().lowestQuote.isLowest).toBe(true);
    expect(okRes.json().quotes.length).toBeGreaterThan(0);
  });

  it('notifies watching student with Tier 1 alert when a mess credit listing is posted and allows buyer inquiry', async () => {
    mockPrisma.mess.findUnique.mockResolvedValue({ id: MESS_ID, name: 'Darling Special Mess' });
    mockPrisma.messCreditListing.create.mockResolvedValue({
      id: LISTING_ID,
      sellerId: TEST_USER_ID,
      messId: MESS_ID,
      mealType: 'DINNER',
      validDate: new Date('2026-12-08T14:00:00Z'),
      creditsCount: 1,
      askingPriceInr: 70,
      status: 'OPEN',
      mess: { id: MESS_ID, name: 'Darling Special Mess' },
      seller: { id: TEST_USER_ID, fullName: 'Aarav Sharma', regNo: '23BCE1042' },
    });
    mockPrisma.messCreditWatch.findMany.mockResolvedValue([
      { id: 'w1', userId: PEER_USER_ID, messId: MESS_ID, maxPriceInr: 90, isActive: true },
    ]);
    mockPrisma.messCreditWatch.findFirst.mockResolvedValue({
      id: 'w1',
      userId: PEER_USER_ID,
      messId: MESS_ID,
      maxPriceInr: 90,
      isActive: true,
    });

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dining/mess-credits/listings',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        messId: MESS_ID,
        mealType: 'DINNER',
        validDate: '2026-12-08T14:00:00.000Z',
        creditsCount: 1,
        askingPriceInr: 70,
      },
    });
    expect(postRes.statusCode).toBe(201);
    expect(storedNotifications).toHaveLength(1);
    expect(storedNotifications[0]?.tier).toBe(1);
    expect(storedNotifications[0]?.matchesRequirement).toBe(true);
    expect(storedNotifications[0]?.surface).toBe('HOME_PUSH');

    mockPrisma.messCreditListing.findUnique.mockResolvedValue({
      id: LISTING_ID,
      sellerId: PEER_USER_ID,
      mess: { id: MESS_ID, name: 'Darling Special Mess' },
      inquiries: [],
      status: 'OPEN',
    });
    mockPrisma.messCreditInquiry.create.mockResolvedValue({
      id: 'inq-1',
      listingId: LISTING_ID,
      senderId: TEST_USER_ID,
      message: 'Hey! Can we meet near MH gate at 7:15 PM?',
      sender: { id: TEST_USER_ID, fullName: 'Aarav Sharma', regNo: '23BCE1042' },
    });

    const inqRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dining/mess-credits/listings/${LISTING_ID}/inquire`,
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { message: 'Hey! Can we meet near MH gate at 7:15 PM?' },
    });
    expect(inqRes.statusCode).toBe(201);
    expect(storedNotifications).toHaveLength(2);
    expect(storedNotifications[1]?.userId).toBe(PEER_USER_ID);
    expect(storedNotifications[1]?.tier).toBe(1);
  });

  it('auto-matches lost and found reports and sends Tier 1 alerts to both reporters', async () => {
    const newFound = {
      id: 'found-1',
      reporterId: TEST_USER_ID,
      kind: 'FOUND' as const,
      title: 'Sony WH-1000XM4 Black Headphone Case',
      description: 'Found matte black Sony headphone case near PRP 214',
      category: 'ELECTRONICS',
      buildingId: null,
      occurredAt: new Date(),
      building: null,
    };
    mockPrisma.lostFoundItem.create.mockResolvedValue(newFound);
    mockPrisma.lostFoundItem.findMany.mockResolvedValue([
      {
        id: 'lost-1',
        reporterId: PEER_USER_ID,
        kind: 'LOST' as const,
        title: 'Black Sony WH-1000XM4 Headphones Case',
        description: 'Lost black Sony headphone case outside PRP 214',
        category: 'ELECTRONICS',
        buildingId: null,
        occurredAt: new Date(),
      },
    ]);
    mockPrisma.lostFoundMatch.upsert.mockResolvedValue({
      id: 'match-1',
      lostItemId: 'lost-1',
      foundItemId: 'found-1',
      score: 0.78,
      status: 'PENDING',
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/utilities/lost-found',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        kind: 'FOUND',
        title: 'Sony WH-1000XM4 Black Headphone Case',
        description: 'Found matte black Sony headphone case near PRP 214',
        category: 'ELECTRONICS',
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().matches).toHaveLength(1);
    expect(storedNotifications).toHaveLength(2);
    expect(storedNotifications.every((n) => n.tier === 1 && n.matchesRequirement === true)).toBe(true);
  });

  it('detects timetable free slots and matches overlapping study groups', async () => {
    mockPrisma.timetableSlot.findMany.mockResolvedValue([
      {
        id: 'slot-1',
        userId: TEST_USER_ID,
        courseId: COURSE_ID,
        dayOfWeek: 1,
        startMinute: 480,
        endMinute: 530,
        course: { id: COURSE_ID, code: 'BCSE302L', title: 'Database Systems' },
      },
      {
        id: 'slot-2',
        userId: TEST_USER_ID,
        courseId: COURSE_ID,
        dayOfWeek: 1,
        startMinute: 660,
        endMinute: 710,
        course: { id: COURSE_ID, code: 'BCSE302L', title: 'Database Systems' },
      },
    ]);
    mockPrisma.studyGroup.findMany.mockResolvedValue([
      {
        id: 'sg-1',
        courseId: COURSE_ID,
        name: 'DBMS Revision',
        dayOfWeek: 1,
        startMinute: 540,
        endMinute: 630,
        course: { id: COURSE_ID, code: 'BCSE302L', title: 'Database Systems' },
      },
    ]);
    mockPrisma.campusFacility.findMany.mockResolvedValue([]);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/academics/timetable/free-slots?dayOfWeek=1',
      headers: { authorization: `Bearer ${studentToken}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.freeSlots[0]?.startLabel).toBe('08:50');
    expect(body.freeSlots[0]?.endLabel).toBe('11:00');
    expect(body.freeSlots[0]?.suggestedStudyGroups).toHaveLength(1);
  });

  it('rejects invalid laundry webhook secret with 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/services/laundry/${MESS_ID}/webhook`,
      headers: { 'x-webhook-secret': 'wrong-secret' },
      payload: { availableMachines: 3, status: 'AVAILABLE' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('exposes auth config, blocks untrusted OAuth redirects, and enforces optional VIT domain restriction', async () => {
    const { env } = await import('../../src/config/env.js');
    const prevRestrict = env.RESTRICT_TO_VIT_DOMAINS;
    const prevAnon = env.SUPABASE_ANON_KEY;
    const prevUrl = env.SUPABASE_URL;

    try {
      env.RESTRICT_TO_VIT_DOMAINS = true;
      env.SUPABASE_URL = 'https://demo-project.supabase.co';
      env.SUPABASE_ANON_KEY = 'demo-anon-key';

      const cfgRes = await app.inject({ method: 'GET', url: '/api/v1/auth/config' });
      expect(cfgRes.statusCode).toBe(200);
      expect(cfgRes.json()).toEqual({
        googleEnabled: true,
        restrictToVitDomains: true,
        allowedDomains: ['vitstudent.ac.in', 'vit.ac.in'],
      });

      const badRedirectRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/google/url?redirectTo=https://phishing.example.com/callback',
      });
      expect(badRedirectRes.statusCode).toBe(400);

      const goodUrlRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/google/url?redirectTo=http://localhost:5173/dashboard/notifications',
      });
      expect(goodUrlRes.statusCode).toBe(200);
      expect(goodUrlRes.json().url).toContain('/auth/v1/authorize?provider=google');

      // Restore SUPABASE_URL to match createTestJwt issuer while keeping domain lock on
      env.SUPABASE_URL = 'https://example.supabase.co';
      const gmailToken = await createTestJwt('supa-gmail-1', 'outsider@gmail.com');
      const blockedSessionRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: { accessToken: gmailToken },
      });
      expect(blockedSessionRes.statusCode).toBe(403);
      expect(blockedSessionRes.json().error.message).toContain('@vitstudent.ac.in');

      mockPrisma.userProfile.upsert.mockResolvedValue({
        id: TEST_USER_ID,
        supabaseUserId: 'supa-student-1',
        vitEmail: 'aarav@vitstudent.ac.in',
        fullName: 'Aarav Sharma',
        role: 'STUDENT',
        regNo: '23BCE1042',
      });
      const vitSessionRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: { accessToken: studentToken },
      });
      expect(vitSessionRes.statusCode).toBe(200);
      expect(vitSessionRes.json().user.vitEmail).toBe('aarav@vitstudent.ac.in');
    } finally {
      env.RESTRICT_TO_VIT_DOMAINS = prevRestrict;
      env.SUPABASE_ANON_KEY = prevAnon;
      env.SUPABASE_URL = prevUrl;
    }
  });
});
