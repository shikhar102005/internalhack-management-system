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
    findUniqueOrThrow: vi.fn(),
    findMany: vi.fn(async (): Promise<Array<{ id: string; vtopCookiesEncrypted: string | null }>> => []),
    upsert: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  notificationPreference: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    createMany: vi.fn(),
  },
  vtopTimetableImport: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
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
    findMany: vi.fn(),
  },
  messQueueSnapshot: {
    findMany: vi.fn(async () => []),
  },
  messReview: {
    aggregate: vi.fn(async () => ({ _avg: { rating: null }, _count: { rating: 0 } })),
  },
  messCreditListing: {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  messCreditBalance: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  messCreditTransaction: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  messCreditWatch: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  messCreditInquiry: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  messCreditUsageLog: {
    create: vi.fn(),
    findMany: vi.fn(),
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
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
  course: {
    upsert: vi.fn(),
  },
  vtopImportLog: {
    create: vi.fn(),
  },
  studyGroup: {
    findMany: vi.fn(),
  },
  sharedNote: {
    create: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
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
  hostelRequest: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  notificationOutbox: {
    create: vi.fn(),
    update: vi.fn(),
  },
  campusEvent: {
    upsert: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  eventRegistration: {
    findUnique: vi.fn(),
    count: vi.fn(),
    upsert: vi.fn(),
  },
  $queryRaw: vi.fn(async () => []),
  $transaction: vi.fn(async (callback: (transaction: object) => Promise<unknown>) =>
    callback(mockPrisma)
  ),
};

vi.mock('../../src/lib/prisma.js', () => ({
  getPrisma: () => mockPrisma,
  disconnectPrisma: vi.fn(),
}));

vi.mock('../../src/modules/transport/rapido-fares.js', () => ({
  RAPIDO_URL: 'https://www.rapido.bike/',
  fetchRapidoFares: vi.fn(),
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
  let adminToken: string;

  beforeAll(async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    process.env.LAUNDRY_WEBHOOK_SECRET = 'test-laundry-secret';

    const { env } = await import('../../src/config/env.js');
    env.SUPABASE_URL = 'https://example.supabase.co';
    env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    env.LAUNDRY_WEBHOOK_SECRET = 'test-laundry-secret';
    env.NODE_ENV = 'development';

    const { buildApp } = await import('../../src/app.js');
    app = await buildApp({ logger: false, startHostelWorker: false });
    await app.ready();
    studentToken = await createTestJwt('supa-student-1', 'aarav@vitstudent.ac.in');
    adminToken = await createTestJwt('supa-admin-1', 'admin@vitstudent.ac.in');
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

  it('allows authenticated PUT requests through the production CORS preflight', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/dining/mess-credits/monthly-total',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-methods']).toContain('PUT');
  });

  it('scans an authenticated paid-mess bill through the Dining OCR endpoint', async () => {
    const { default: sharp } = await import('sharp');
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600">
      <rect width="100%" height="100%" fill="white"/>
      <g font-family="Arial, sans-serif" font-size="64" font-weight="700" fill="black">
        <text x="50" y="120">Paid Mess Receipt</text>
        <text x="50" y="220">Date: 12/12/2026</text>
        <text x="50" y="320">Masala Dosa 250</text>
        <text x="50" y="420">Credits Used: 250</text>
        <text x="50" y="520">Credits Left: 8750</text>
      </g>
    </svg>`);
    const imageBase64 = (await sharp(svg).png().toBuffer()).toString('base64');
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/dining/mess-credits/usage/scan-bill',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { imageBase64 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      items: expect.arrayContaining([expect.stringMatching(/masala dosa/i)]),
      creditsUsed: 250,
      creditsLeft: 8750,
      consumedDate: '2026-12-12',
    });
    expect(response.json().rawText).toContain('Masala');
  }, 35_000);

  it('provisions authenticated profiles by provider subject', async () => {
    mockPrisma.userProfile.findUnique.mockResolvedValueOnce(null);
    mockPrisma.userProfile.upsert.mockResolvedValueOnce({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav',
      role: 'STUDENT',
    });
    const response = await app.inject({
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(mockPrisma.userProfile.upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { supabaseUserId: 'supa-student-1' },
      update: { vitEmail: 'aarav@vitstudent.ac.in' },
      create: expect.objectContaining({ role: 'STUDENT' }),
    }));
  });

  it('requires a Supabase token expiration', async () => {
    const token = await new SignJWT({ email: 'aarav@vitstudent.ac.in' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('supa-student-1')
      .setIssuer('https://example.supabase.co/auth/v1')
      .setAudience('authenticated')
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));
    const response = await app.inject({
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(401);
    expect(mockPrisma.userProfile.findUnique).not.toHaveBeenCalled();
  });

  it('serves OpenAPI JSON including the hostel module and excluding shuttle tracking', async () => {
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
    expect(paths).toContain('/api/v1/hostel/cleaning');
    expect(paths).toContain('/api/v1/hostel/maintenance');
    expect(paths).toContain('/api/v1/hostel/requests');
    expect(paths).toContain('/api/v1/hostel/test-delivery');

    expect(paths.some((p) => p.includes('shuttle'))).toBe(false);
  });

  it('serves the cleaning test page and local QR decoder bundle', async () => {
    const res = await app.inject({ method: 'GET', url: '/hostel-test' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Test cleaning message');
    expect(res.body).toContain('Room cleaning required');
    expect(res.body).toContain('group-qr');
    expect(res.body).toContain('/hostel-test/qr-decoder.js');
    expect(res.body).toContain('/api/v1/auth/login');
    expect(res.body).toContain('/api/v1/hostel/groups/cleaning/invite');
    expect(res.body).not.toContain('/api/v1/hostel/test-delivery/group');
    expect(res.body).toContain("authorization: 'Bearer ' + accessToken");
    expect(res.body).toContain("JSON.stringify({ target: 'cleaning', text: 'Room cleaning required' })");

    const decoder = await app.inject({ method: 'GET', url: '/hostel-test/qr-decoder.js' });
    expect(decoder.statusCode).toBe(200);
    expect(decoder.headers['content-type']).toContain('application/javascript');
    expect(decoder.body).toContain('jsQR');
  });

  it('sends a one-off test message from the authenticated development endpoint', async () => {
    const { env } = await import('../../src/config/env.js');
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    const fetchMock = vi.fn(async () => Response.json({ messageId: 'outbound-1', status: 'confirmed' }, { status: 202 }));
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    vi.stubGlobal('fetch', fetchMock);

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/hostel/test-delivery',
        headers: { authorization: `Bearer ${studentToken}` },
        payload: { target: 'cleaning', text: 'room cleaning required' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'confirmed', target: 'cleaning' });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://sender.example/send',
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-secret': 'test-secret' }),
          body: JSON.stringify({ target: 'cleaning', text: 'room cleaning required' }),
        })
      );
    } finally {
      vi.unstubAllGlobals();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('configures the cleaning group through the authenticated admin invite route', async () => {
    const { env } = await import('../../src/config/env.js');
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    vi.stubGlobal('fetch', fetchMock);
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: 'admin-profile-id',
      supabaseUserId: 'supa-admin-1',
      vitEmail: 'admin@vitstudent.ac.in',
      fullName: 'Hostel Admin',
      role: 'ADMIN',
    });

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/hostel/groups/cleaning/invite',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { inviteUrl: 'https://chat.whatsapp.com/ExampleInviteCode' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'configured', target: 'cleaning' });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://sender.example/groups/cleaning/invite',
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-secret': 'test-secret' }),
          body: JSON.stringify({ inviteUrl: 'https://chat.whatsapp.com/ExampleInviteCode' }),
        })
      );
    } finally {
      vi.unstubAllGlobals();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('persists the room parsed from HTML VTOP import', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/integration/vtop/import',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        mode: 'HTML',
        html: '<span data-vtop-room-number>312</span>',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockPrisma.userProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: TEST_USER_ID },
        data: expect.objectContaining({ roomNumber: '312' }),
      })
    );
  });

  it('preserves an explicitly supplied room over the parsed HTML VTOP room', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/integration/vtop/import',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        mode: 'HTML',
        html: '<span data-vtop-room-number>312</span>',
        profile: { roomNumber: '415' },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockPrisma.userProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: TEST_USER_ID },
        data: expect.objectContaining({ roomNumber: '415' }),
      })
    );
  });

  it('rejects cleaning requests when the authenticated student has no room', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hostel/cleaning',
      headers: { authorization: `Bearer ${studentToken}` },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toContain('Your hostel block, room number, and WhatsApp phone number are not set');
    expect(mockPrisma.hostelRequest.create).not.toHaveBeenCalled();

    const bodyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/hostel/cleaning',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { roomNumber: '999' },
    });
    expect(bodyRes.statusCode).toBe(400);
  });

  it('creates a cleaning request and outbox row atomically using the student profile room', async () => {
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      role: 'STUDENT',
      regNo: '23BCE1042',
      hostelBlock: 'Block A',
      roomNumber: '312',
      phone: '+91 9876543210',
    });
    mockPrisma.hostelRequest.findFirst.mockResolvedValue(null);
    mockPrisma.hostelRequest.create.mockResolvedValue({
      id: 'hostel-request-1',
      type: 'CLEANING',
      userId: TEST_USER_ID,
      room: '312',
      createdAt: new Date(),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hostel/cleaning',
      headers: { authorization: `Bearer ${studentToken}` },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ request: { room: '312', roomNumber: '312' }, deliveryStatus: 'PENDING' });
    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockPrisma.hostelRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ room: '312', type: 'CLEANING' }) })
    );
    expect(mockPrisma.notificationOutbox.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channel: 'whatsappGroup',
          payload: { target: 'cleaning', text: 'Room cleaning required: Block A, Room 312', verifyMembership: true },
        }),
      })
    );
  });

  it('saves and checks a normalized WhatsApp number for the signed-in student', async () => {
    const { env } = await import('../../src/config/env.js');
    const { resumeHostelMembershipChecks } = await import('../../src/modules/hostel/notification-channel.js');
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    resumeHostelMembershipChecks();
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID, supabaseUserId: 'supa-student-1', role: 'STUDENT',
      vitEmail: 'aarav@vitstudent.ac.in', phone: '+919000000001',
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      expect(JSON.parse(String(options?.body))).toEqual({ phone: '+919000000014' });
      return Response.json({ inGroup: String(url).includes('/cleaning/') });
    });
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/v1/hostel/verify-whatsapp',
        headers: { authorization: 'Bearer ' + studentToken }, payload: { phone: '09000000014' },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        phone: '+919000000014', cleaning: { status: 'member' }, maintenance: { status: 'not_member' },
      });
      expect(mockPrisma.userProfile.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        where: { id: TEST_USER_ID }, data: { phone: '+919000000014' },
      }));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      fetchMock.mockRestore();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
      resumeHostelMembershipChecks();
    }
  });

  it('requests a join link for the configured group and distinguishes permission failures', async () => {
    const { env } = await import('../../src/config/env.js');
    const previous = { url: env.WHATSAPP_SENDER_URL, secret: env.WHATSAPP_SENDER_SECRET, invite: env.HOSTEL_MAINTENANCE_INVITE_URL };
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    env.HOSTEL_MAINTENANCE_INVITE_URL = undefined;
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID, supabaseUserId: 'supa-student-1', role: 'STUDENT',
      vitEmail: 'aarav@vitstudent.ac.in', hostelBlock: 'MH-Q', roomNumber: '412', phone: '+919000000001',
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ inviteCode: 'FixtureGroupLink123' }))
      .mockResolvedValueOnce(Response.json({}, { status: 403 }));
    try {
      const path = '/api/v1/hostel/groups/maintenance/join-link';
      expect((await app.inject({ method: 'POST', url: path })).statusCode).toBe(401);
      const options = { method: 'POST' as const, url: path, headers: { authorization: 'Bearer ' + studentToken } };
      const response = await app.inject(options);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ inviteUrl: 'https://chat.whatsapp.com/FixtureGroupLink123' });
      expect(fetchMock).toHaveBeenCalledWith('https://sender.example/groups/maintenance/invite', expect.objectContaining({
        headers: { 'x-secret': 'test-secret' }, redirect: 'error',
      }));
      const forbidden = await app.inject(options);
      expect(forbidden.statusCode).toBe(409);
      expect(forbidden.json().error.code).toBe('HOSTEL_INVITE_PERMISSION');
    } finally {
      fetchMock.mockRestore();
      env.WHATSAPP_SENDER_URL = previous.url;
      env.WHATSAPP_SENDER_SECRET = previous.secret;
      env.HOSTEL_MAINTENANCE_INVITE_URL = previous.invite;
    }
  });

  it('restricts device pairing to admins and signed-in grant holders', async () => {
    const { env } = await import('../../src/config/env.js');
    const { signHostelPairingGrant, hostelPairingGrantLifetimeMs } = await import('../../src/modules/hostel/hostel-pairing-access.js');
    const previous = { url: env.WHATSAPP_SENDER_URL, secret: env.WHATSAPP_SENDER_SECRET };
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'server-only-secret';
    const path = '/api/v1/hostel/admin/whatsapp-device';
    const adminHeaders = { authorization: 'Bearer ' + adminToken };
    const studentHeaders = { authorization: 'Bearer ' + studentToken };
    const grantHeader = 'x-hostel-pairing-grant';
    const expiresAt = Date.now() + 60_000;
    const grant = signHostelPairingGrant('server-only-secret', expiresAt);
    const qrGrant = signHostelPairingGrant('server-only-secret', expiresAt, 'qr');
    const qrPath = '/api/v1/hostel/operator/whatsapp-qr';
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: path, headers: { [grantHeader]: grant } })).statusCode).toBe(401);
      for (const token of [undefined, grant, signHostelPairingGrant('server-only-secret', Date.now() - 1, 'qr')]) {
        expect((await app.inject({
          method: 'GET', url: qrPath, ...(token ? { headers: { authorization: 'Bearer ' + token } } : {}),
        })).statusCode).toBe(403);
      }
      expect((await app.inject({
        method: 'POST', url: qrPath, headers: { authorization: 'Bearer ' + qrGrant },
      })).statusCode).toBe(404);
      mockPrisma.userProfile.findUnique.mockResolvedValue({ id: TEST_USER_ID, role: 'STUDENT' });
      for (const method of ['GET', 'POST'] as const) {
        expect((await app.inject({
          method, url: path, headers: studentHeaders,
          ...(method === 'POST' ? { payload: { phone: '+919000000001' } } : {}),
        })).statusCode).toBe(403);
      }
      for (const invalid of [
        signHostelPairingGrant('server-only-secret', Date.now() - 1_000),
        signHostelPairingGrant('server-only-secret', Date.now() + hostelPairingGrantLifetimeMs + 60_000),
        signHostelPairingGrant('other-secret', expiresAt),
        qrGrant,
      ]) {
        expect((await app.inject({ method: 'GET', url: path, headers: { ...studentHeaders, [grantHeader]: invalid } })).statusCode).toBe(403);
      }
      expect(fetchMock).not.toHaveBeenCalled();

      const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
      fetchMock.mockResolvedValueOnce(Response.json({ state: 'qr', image }));
      const directQr = await app.inject({
        method: 'GET', url: qrPath, headers: { authorization: 'Bearer ' + qrGrant },
      });
      expect(directQr.statusCode).toBe(200);
      expect(directQr.headers['cache-control']).toBe('private, no-store');
      expect(directQr.json()).toEqual({ state: 'qr', image });
      const pairingHeaders = { ...studentHeaders, [grantHeader]: grant };
      fetchMock.mockResolvedValueOnce(Response.json({ state: 'qr', image }));
      const qr = await app.inject({ method: 'GET', url: path, headers: pairingHeaders });
      expect(qr.statusCode).toBe(200);
      expect(qr.headers['cache-control']).toBe('private, no-store');
      expect(qr.json()).toEqual({ state: 'qr', image });

      const codeRequest = { method: 'POST' as const, url: path, headers: pairingHeaders, payload: { phone: '+91 90000 00001' } };
      fetchMock.mockResolvedValueOnce(Response.json({ state: 'code', code: 'ABCD1234' }));
      const code = await app.inject(codeRequest);
      expect(code.statusCode).toBe(200);
      expect(code.headers['cache-control']).toBe('private, no-store');
      expect(code.json()).toEqual({ state: 'code', code: 'ABCD1234' });
      expect(fetchMock).toHaveBeenLastCalledWith('https://sender.example/device-pairing', expect.objectContaining({
        method: 'POST', headers: { 'x-secret': 'server-only-secret', 'content-type': 'application/json' },
        redirect: 'error', body: JSON.stringify({ phone: '+919000000001' }),
      }));

      fetchMock.mockResolvedValueOnce(Response.json({ error: 'private detail' }, { status: 429 }));
      const throttled = await app.inject(codeRequest);
      expect(throttled.statusCode).toBe(429);
      expect(throttled.body).not.toContain('private detail');
      mockPrisma.userProfile.findUnique.mockResolvedValue({ id: 'device-test-admin', role: 'ADMIN' });
      fetchMock.mockResolvedValueOnce(Response.json({ state: 'ready' }));
      const ready = await app.inject({ method: 'GET', url: path, headers: adminHeaders });
      expect(ready.json()).toEqual({ state: 'ready' });
    } finally {
      fetchMock.mockRestore();
      env.WHATSAPP_SENDER_URL = previous.url;
      env.WHATSAPP_SENDER_SECRET = previous.secret;
    }
  });

  it('lets the designated VITSY account pair the hostel sender without an admin role or grant', async () => {
    const { env } = await import('../../src/config/env.js');
    const previous = {
      operator: env.HOSTEL_WHATSAPP_OPERATOR_ID,
      url: env.WHATSAPP_SENDER_URL,
      secret: env.WHATSAPP_SENDER_SECRET,
    };
    env.HOSTEL_WHATSAPP_OPERATOR_ID = TEST_USER_ID;
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'server-only-secret';
    const path = '/api/v1/hostel/admin/whatsapp-device';
    const headers = { authorization: 'Bearer ' + studentToken };
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      mockPrisma.userProfile.findUnique.mockResolvedValue({ id: 'another-student', role: 'STUDENT' });
      const denied = await app.inject({ method: 'GET', url: path, headers });
      expect(denied.statusCode).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();

      mockPrisma.userProfile.findUnique.mockResolvedValue({ id: TEST_USER_ID, role: 'STUDENT' });
      const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
      fetchMock.mockResolvedValueOnce(Response.json({ state: 'qr', image }));
      const qr = await app.inject({ method: 'GET', url: path, headers });
      expect(qr.statusCode).toBe(200);
      expect(qr.json()).toEqual({ state: 'qr', image });

      fetchMock.mockResolvedValueOnce(Response.json({ state: 'code', code: 'ABCD1234' }));
      const code = await app.inject({
        method: 'POST', url: path, headers, payload: { phone: '+919000000012' },
      });
      expect(code.statusCode).toBe(200);
      expect(code.json()).toEqual({ state: 'code', code: 'ABCD1234' });
    } finally {
      fetchMock.mockRestore();
      env.HOSTEL_WHATSAPP_OPERATOR_ID = previous.operator;
      env.WHATSAPP_SENDER_URL = previous.url;
      env.WHATSAPP_SENDER_SECRET = previous.secret;
    }
  });

  it('returns an existing ticket when the student retries the same request ID', async () => {
    const requestId = '4a6a3949-c04a-4dbc-bf5a-6bf7e63d8080';
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      role: 'STUDENT',
    });
    mockPrisma.hostelRequest.findFirst.mockResolvedValue({
      id: requestId, type: 'CLEANING', userId: TEST_USER_ID, room: '312',
      outbox: { status: 'SENT', whatsappMessageId: 'device-receipt' },
    });
    const response = await app.inject({
      method: 'POST', url: '/api/v1/hostel/cleaning', payload: { requestId },
      headers: { authorization: 'Bearer ' + studentToken },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ request: { id: requestId }, deliveryStatus: 'SENT' });
    expect(mockPrisma.hostelRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: requestId, userId: TEST_USER_ID, type: 'CLEANING' },
    }));
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('allows repeated cleaning requests without a two-hour cooldown', async () => {
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      role: 'STUDENT',
      hostelBlock: 'Block A',
      roomNumber: '312',
      phone: '+91 9876543210',
    });
    mockPrisma.hostelRequest.findFirst.mockResolvedValue({ id: 'recent-cleaning' });
    mockPrisma.hostelRequest.create.mockResolvedValue({
      id: 'hostel-request-2',
      type: 'CLEANING',
      userId: TEST_USER_ID,
      room: '312',
      createdAt: new Date(),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/hostel/cleaning',
      headers: { authorization: `Bearer ${studentToken}` },
    });

    expect(res.statusCode).toBe(201);
    expect(mockPrisma.hostelRequest.create).toHaveBeenCalledOnce();
    expect(mockPrisma.notificationOutbox.create).toHaveBeenCalledOnce();
  });

  it('saves a cleaning request for later membership verification when the sender is disconnected', async () => {
    const { env } = await import('../../src/config/env.js');
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ error: 'WhatsApp sender is not ready' }, { status: 503 }));
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID, supabaseUserId: 'supa-student-1', vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma', role: 'STUDENT', hostelBlock: 'Block A', roomNumber: '312', phone: '+91 9876543210',
    });
    mockPrisma.hostelRequest.create.mockResolvedValue({ id: 'deferred-request', type: 'CLEANING', room: '312' });
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/v1/hostel/cleaning', headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ deliveryStatus: 'PENDING', awaitingMembership: true });
      expect(mockPrisma.notificationOutbox.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ payload: expect.objectContaining({ verifyMembership: true }) }),
      }));
    } finally {
      fetchMock.mockRestore();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('validates maintenance requests and accepts one without a photo', async () => {
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID,
      supabaseUserId: 'supa-student-1',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      role: 'STUDENT',
      hostelBlock: 'Block A',
      roomNumber: '312',
      phone: '+91 9876543210',
    });
    mockPrisma.hostelRequest.create.mockResolvedValue({
      id: 'hostel-maintenance-1',
      type: 'MAINTENANCE',
      userId: TEST_USER_ID,
      room: '312',
      createdAt: new Date(),
    });

    const headers = { authorization: `Bearer ${studentToken}` };
    const invalidPayloads = [
      { category: 'INVALID', description: 'Broken light' },
      { category: 'ELECTRICAL', description: '   ' },
      { category: 'ELECTRICAL', description: 'x'.repeat(141) },
    ];
    for (const payload of invalidPayloads) {
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/v1/hostel/maintenance',
        headers,
        payload,
      });
      expect(invalid.statusCode).toBe(400);
    }

    const accepted = await app.inject({
      method: 'POST',
      url: '/api/v1/hostel/maintenance',
      headers,
      payload: { category: 'ELECTRICAL', description: '  Broken light  ' },
    });

    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toMatchObject({ request: { room: '312', roomNumber: '312' } });
    expect(mockPrisma.hostelRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          category: 'ELECTRICAL',
          description: 'Broken light',
          photoPath: undefined,
        }),
      })
    );
  });

  it('lists only the authenticated caller’s hostel requests and delivery status', async () => {
    mockPrisma.hostelRequest.findMany.mockResolvedValue([
      {
        id: 'hostel-request-1',
        userId: TEST_USER_ID,
        type: 'MAINTENANCE',
        room: '312',
        outbox: { status: 'SENT', whatsappMessageId: 'outbound-1' },
      },
      {
        id: 'legacy-request',
        type: 'CLEANING',
        room: '312',
        outbox: { status: 'SENT' },
      },
      {
        id: 'pending-receipt',
        type: 'CLEANING',
        room: '312',
        outbox: { status: 'PENDING', whatsappMessageId: 'outbound-2' },
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/hostel/requests',
      headers: { authorization: `Bearer ${studentToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(mockPrisma.hostelRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: TEST_USER_ID } })
    );
    expect(res.json().requests).toEqual([
      expect.objectContaining({ id: 'hostel-request-1', room: '312', roomNumber: '312', deliveryStatus: 'SENT' }),
      expect.objectContaining({ id: 'legacy-request', deliveryStatus: 'UNCONFIRMED' }),
      expect.objectContaining({ id: 'pending-receipt', deliveryStatus: 'AWAITING_CONFIRMATION' }),
    ]);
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

  it('uses the signed-in student for landing notifications even when a user ID is supplied', async () => {
    const url = '/api/v1/notifications?view=landing&userId=someone-else';
    expect((await app.inject({ url })).statusCode).toBe(401);
    mockPrisma.notification.findMany.mockResolvedValueOnce([]);
    const result = await app.inject({ url, headers: { authorization: `Bearer ${studentToken}` } });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ notifications: [] });
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(mockPrisma.notification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: TEST_USER_ID }),
    }));
  });

  it('streams private alerts for the student and a public refresh signal for Lost & Found', async () => {
    const { notificationBus } = await import('../../src/modules/notifications/notification.service.js');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(address + '/api/v1/notifications/stream', {
      headers: { authorization: `Bearer ${studentToken}` },
      signal: AbortSignal.timeout(4000),
    });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      expect((await reader.read()).value).toContain('event: connected');
      notificationBus.emit('user:other', { id: 'other-alert' });
      notificationBus.emit(`user:${TEST_USER_ID}`, { id: 'own-alert' });
      const event = (await reader.read()).value;
      expect(event).toContain('event: notification');
      expect(event).toContain('own-alert');
      expect(event).not.toContain('other-alert');
      notificationBus.emit('lost-found-posted');
      expect((await reader.read()).value).toContain('event: lost-found-posted\ndata: {}');
    } finally {
      await reader.cancel();
    }
  });

  it('scopes the landing list of registered events to the authenticated student', async () => {
    const url = '/api/v1/events?upcomingOnly=false&registeredOnly=true';
    expect((await app.inject({ url })).statusCode).toBe(401);
    mockPrisma.campusEvent.findMany.mockResolvedValueOnce([]);
    const result = await app.inject({ url, headers: { authorization: `Bearer ${studentToken}` } });
    expect(result.statusCode).toBe(200);
    expect(mockPrisma.campusEvent.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ registrations: { some: { userId: TEST_USER_ID, status: 'REGISTERED' } } }),
    }));
  });

  it('enforces RBAC role restriction on POST /api/v1/events (403 for STUDENT)', async () => {
    const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 4 * 60 * 60 * 1000);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/events',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        title: 'Club Hackathon',
        description: 'Open innovation event',
        venue: 'PRP-214',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        capacity: 100,
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('validates transport requests and combines Google road data with provider rates', async () => {
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/transport/cabs/compare',
      payload: { pickup: { label: 'A', lat: 999, lng: 79 }, drop: { label: 'B', lat: 12, lng: 79 } },
    });
    expect(badRes.statusCode).toBe(400);

    const { env } = await import('../../src/config/env.js');
    const previousKey = env.GOOGLE_MAPS_API_KEY;
    const pickup = { label: 'VIT Main Gate', placeId: 'pickup-id' };
    const drop = { label: 'Katpadi Junction Railway Station', placeId: 'drop-id' };
    const { fetchRapidoFares } = await import('../../src/modules/transport/rapido-fares.js');
    const redirectUrl = 'https://m.rapido.bike/unup-home/seo/VIT/Katpadi?version=v3';
    const rapidoAuto = {
      provider: 'Rapido', vehicle: 'AUTO', rideTier: 'Auto',
      price: { kind: 'LIVE_RANGE', minInr: 54, maxInr: 65 }, redirectUrl,
    } as const;
    vi.mocked(fetchRapidoFares).mockResolvedValueOnce({ redirectUrl, quotes: [rapidoAuto] });
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('places.googleapis.com')) return Response.json({
        suggestions: [{ placePrediction: { placeId: drop.placeId, text: { text: drop.label } } }],
      });
      if (url.includes('routes.googleapis.com')) return Response.json({
        routes: [{
          distanceMeters: 4680,
          duration: '661s',
          legs: [{
            startLocation: { latLng: { latitude: 12.9692, longitude: 79.1559 } },
            endLocation: { latLng: { latitude: 12.9718, longitude: 79.1382 } },
          }],
        }],
      });
      if (url.includes('maya')) return new Response('<table><tr><td>Wagon R</td><td>Rs.120/- (4 KM)</td><td>Rs.21/-</td><td>Rs.23/-</td></tr></table>');
      if (url.includes('taxi-services-in-vellore')) return new Response('<main>Starting at just ₹12/km</main>');
      return new Response('<main>Check in the app</main>');
    });
    try {
      env.GOOGLE_MAPS_API_KEY = undefined;
      const search = { method: 'POST', url: '/api/v1/transport/places/search', payload: { input: 'Katpadi' } } as const;
      const unavailable = await app.inject(search);
      expect(unavailable.statusCode).toBe(503);
      expect(fetcher).not.toHaveBeenCalled();

      env.GOOGLE_MAPS_API_KEY = 'test-maps-key';
      fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
      const places = await app.inject(search);
      expect(places.statusCode).toBe(200);
      expect(places.json()).toEqual({ places: [drop] });
      expect(places.headers['cache-control']).toBe('no-store');
      expect(fetcher.mock.calls.filter(([url]) => String(url).includes('places.googleapis.com'))).toHaveLength(2);

      const result = await app.inject({
        method: 'POST', url: '/api/v1/transport/cabs/compare', payload: { pickup, drop },
      });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({
        distanceKm: 4.68, estimatedDurationMinutes: 12, routeSource: 'GOOGLE_MAPS', localTariffsApply: true,
      });
      expect(result.json().quotes).toEqual(expect.arrayContaining([
        expect.objectContaining({ provider: 'Maya Call Taxi', vehicle: 'CAB', price: expect.objectContaining({ kind: 'METER_ESTIMATE', amountInr: 134.28 }) }),
        expect.objectContaining({ provider: 'Red Taxi', vehicle: 'AUTO', price: { kind: 'PROVIDER_APP' } }),
        rapidoAuto,
        expect.objectContaining({ provider: 'Rapido', vehicle: 'CAB', price: { kind: 'PROVIDER_APP' }, redirectUrl }),
      ]));
      expect(fetchRapidoFares).toHaveBeenCalledWith('12.969200,79.155900', '12.971800,79.138200');
      const routeRequest = fetcher.mock.calls.find(([url]) => String(url).includes('routes.googleapis.com'))?.[1];
      expect(JSON.parse(String(routeRequest?.body))).toMatchObject({
        origin: { placeId: pickup.placeId }, destination: { placeId: drop.placeId }, travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE',
      });
      vi.mocked(fetchRapidoFares).mockResolvedValueOnce({ redirectUrl, quotes: [] });
      const gps = { label: 'Current location', lat: 12.969253, lng: 79.156118 };
      const gpsResult = await app.inject({
        method: 'POST', url: '/api/v1/transport/cabs/compare', payload: { pickup: gps, drop },
      });
      expect(gpsResult.statusCode).toBe(200);
      const gpsRequest = fetcher.mock.calls.filter(([url]) => String(url).includes('routes.googleapis.com')).at(-1)?.[1];
      expect(JSON.parse(String(gpsRequest?.body))).toMatchObject({
        origin: { location: { latLng: { latitude: gps.lat, longitude: gps.lng } } },
        destination: { placeId: drop.placeId },
      });
      expect(fetchRapidoFares).toHaveBeenLastCalledWith('12.969253,79.156118', '12.971800,79.138200');
      expect(mockPrisma.cabFareQueryLog.create).not.toHaveBeenCalled();
      const fares = await app.inject({ method: 'GET', url: '/api/v1/transport/fares' });
      expect(fares.statusCode).toBe(200);
      expect(fares.json().quotes).toEqual(expect.arrayContaining([
        expect.objectContaining({ provider: 'Red Taxi', vehicle: 'CAB', price: expect.objectContaining({ kind: 'PUBLISHED_PER_KM', amountInr: 12 }) }),
      ]));
    } finally {
      env.GOOGLE_MAPS_API_KEY = previousKey;
      fetcher.mockRestore();
    }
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
        creditsCount: 100,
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
        reporterPhone: '+12025550101',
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
    const prevCors = env.CORS_ORIGIN;

    try {
      env.RESTRICT_TO_VIT_DOMAINS = true;
      env.SUPABASE_URL = 'https://demo-project.supabase.co';
      env.SUPABASE_ANON_KEY = 'demo-anon-key';
      env.CORS_ORIGIN = 'http://localhost:5173,https://campus.example.com';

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
      const previewRes = await app.inject({
        url: '/api/v1/auth/google/url?redirectTo=https://preview.vercel.app/callback',
      });
      expect(previewRes.statusCode).toBe(400);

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
      env.CORS_ORIGIN = prevCors;
    }
  });

  it('lists VIT Vellore campus restaurants via GET /api/v1/dining/restaurants', async () => {
    mockPrisma.mess.findMany.mockResolvedValueOnce([
      {
        id: MESS_ID,
        code: 'DARLING-FC',
        name: 'Darling Food Court (FC)',
        block: 'Near TT / SJT',
        type: 'FOOD_PARK',
        timings: { lunch: '11:30 - 16:00' },
        createdAt: new Date(),
      },
    ]);

    const res = await app.inject({ method: 'GET', url: '/api/v1/dining/restaurants' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.restaurants).toHaveLength(1);
    expect(body.restaurants[0].code).toBe('DARLING-FC');
    expect(body.restaurants[0].queue.crowdLevel).toBe('LOW');
  });

  it('tracks remaining mess credits for L-PAID, K-PAID, F-PAID, and T-PAID messes', async () => {
    mockPrisma.mess.findMany.mockResolvedValueOnce([
      { id: '11111111-0000-4000-8000-000000000001', code: 'F-PAID', name: 'F-Block Paid Mess', block: 'LH-F Block', type: 'PAID' },
      { id: '11111111-0000-4000-8000-000000000002', code: 'K-PAID', name: 'K-Block Paid Mess', block: 'MH-K Block', type: 'PAID' },
      { id: '11111111-0000-4000-8000-000000000003', code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block', type: 'PAID' },
      { id: '11111111-0000-4000-8000-000000000004', code: 'T-PAID', name: 'T-Block Paid Mess', block: 'MH-T Block', type: 'PAID' },
    ]);
    mockPrisma.messCreditBalance.findMany.mockResolvedValueOnce([
      {
        messId: '11111111-0000-4000-8000-000000000003',
        remainingCredits: 18,
        updatedAt: new Date(),
        mess: { id: '11111111-0000-4000-8000-000000000003', code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block', type: 'PAID' },
      },
    ]);

    const getRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dining/mess-credits/balances',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(getRes.statusCode).toBe(200);
    const balances = getRes.json().balances as Array<{ messCode: string; remainingCredits: number }>;
    expect(balances.map((b) => b.messCode)).toEqual(['F-PAID', 'K-PAID', 'L-PAID', 'T-PAID']);
    expect(balances.find((b) => b.messCode === 'L-PAID')?.remainingCredits).toBe(18);
    expect(balances.find((b) => b.messCode === 'K-PAID')?.remainingCredits).toBe(0);

    mockPrisma.mess.findUnique.mockResolvedValueOnce({
      id: '11111111-0000-4000-8000-000000000002',
      code: 'K-PAID',
      name: 'K-Block Paid Mess',
      block: 'MH-K Block',
      type: 'PAID',
    });
    mockPrisma.messCreditBalance.upsert.mockResolvedValueOnce({
      messId: '11111111-0000-4000-8000-000000000002',
      remainingCredits: 14,
      updatedAt: new Date(),
      mess: { id: '11111111-0000-4000-8000-000000000002', code: 'K-PAID', name: 'K-Block Paid Mess', block: 'MH-K Block', type: 'PAID' },
    });

    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/dining/mess-credits/balances',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { messCode: 'K-PAID', remainingCredits: 14 },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().balance.messCode).toBe('K-PAID');
    expect(putRes.json().balance.remainingCredits).toBe(14);
  });

  it('stores monthly credits on the profile and serves usage history and OCR-backed logs', async () => {
    mockPrisma.userProfile.updateMany.mockResolvedValueOnce({ count: 1 });
    const saveTotal = await app.inject({
      method: 'PUT',
      url: '/api/v1/dining/mess-credits/monthly-total',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { totalCredits: 9000 },
    });
    expect(saveTotal.statusCode).toBe(200);
    expect(saveTotal.json()).toMatchObject({ totalCredits: 9000, remainingCredits: 9000 });
    expect(mockPrisma.userProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: TEST_USER_ID, monthlyCreditsTotal: 0 },
      data: expect.objectContaining({ monthlyCreditsTotal: 9000, monthlyCreditsRemaining: 9000 }),
    }));
    mockPrisma.userProfile.updateMany.mockResolvedValueOnce({ count: 0 });
    const duplicateSetup = await app.inject({
      method: 'PUT',
      url: '/api/v1/dining/mess-credits/monthly-total',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { totalCredits: 8000 },
    });
    expect(duplicateSetup.statusCode).toBe(409);

    mockPrisma.userProfile.findUniqueOrThrow.mockResolvedValueOnce({
      monthlyCreditsTotal: 9000,
      monthlyCreditsRemaining: 8750,
      monthlyCreditsMonth: new Date().toISOString().slice(0, 7),
    });
    const summary = await app.inject({
      method: 'GET',
      url: '/api/v1/dining/mess-credits/summary',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json()).toMatchObject({ totalCredits: 9000, remainingCredits: 8750 });

    const savedLog = {
      id: '77777777-7777-4777-8777-777777777777',
      userId: TEST_USER_ID,
      consumedDate: new Date('2026-12-12T00:00:00.000Z'),
      items: ['Masala Dosa'],
      creditsUsed: 250,
      remainingCredits: 8750,
      source: 'BILL_SCAN',
      rawBillText: 'Masala Dosa 250\\nGrand Total 250',
    };
    mockPrisma.$queryRaw.mockResolvedValueOnce([]);
    mockPrisma.userProfile.findUniqueOrThrow.mockResolvedValueOnce({
      monthlyCreditsTotal: 9000,
      monthlyCreditsRemaining: 9000,
      monthlyCreditsMonth: new Date().toISOString().slice(0, 7),
    });
    mockPrisma.userProfile.update.mockResolvedValueOnce({});
    mockPrisma.messCreditUsageLog.create.mockResolvedValueOnce(savedLog);
    const saveUsage = await app.inject({
      method: 'POST',
      url: '/api/v1/dining/mess-credits/usage',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        consumedDate: '2026-12-12',
        items: savedLog.items,
        creditsUsed: 250,
        source: 'BILL_SCAN',
        rawBillText: savedLog.rawBillText,
      },
    });
    expect(saveUsage.statusCode).toBe(201);
    expect(mockPrisma.messCreditUsageLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: TEST_USER_ID,
        source: 'BILL_SCAN',
        rawBillText: savedLog.rawBillText,
      }),
    }));
    mockPrisma.messCreditUsageLog.findMany.mockResolvedValueOnce([savedLog]);
    const history = await app.inject({
      method: 'GET',
      url: '/api/v1/dining/mess-credits/usage',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().logs[0]).toMatchObject({ source: 'BILL_SCAN', rawBillText: savedLog.rawBillText });
  });

  it('supports buying, completing, and listing mess credit transactions', async () => {
    const TX_ID = '66666666-6666-4666-8666-666666666666';
    mockPrisma.messCreditListing.findUnique.mockResolvedValueOnce({
      id: LISTING_ID,
      sellerId: PEER_USER_ID,
      messId: MESS_ID,
      mealType: 'DINNER',
      creditsCount: 2,
      askingPriceInr: 150,
      status: 'OPEN',
      mess: { id: MESS_ID, code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block' },
    });
    mockPrisma.messCreditListing.updateMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.messCreditTransaction.create.mockResolvedValueOnce({
      id: TX_ID,
      listingId: LISTING_ID,
      sellerId: PEER_USER_ID,
      buyerId: TEST_USER_ID,
      messId: MESS_ID,
      mealType: 'DINNER',
      creditsCount: 2,
      amountInr: 150,
      status: 'PENDING',
      mess: { id: MESS_ID, code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block' },
      seller: { id: PEER_USER_ID, fullName: 'Diya Menon', regNo: '23BCE1189' },
      buyer: { id: TEST_USER_ID, fullName: 'Aarav Sharma', regNo: '23BCE1042' },
    });

    const buyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dining/mess-credits/listings/${LISTING_ID}/buy`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(buyRes.statusCode).toBe(201);
    expect(buyRes.json().transaction.status).toBe('PENDING');

    mockPrisma.messCreditTransaction.findUnique.mockResolvedValueOnce({
      id: TX_ID,
      listingId: LISTING_ID,
      sellerId: PEER_USER_ID,
      buyerId: TEST_USER_ID,
      messId: MESS_ID,
      mealType: 'DINNER',
      creditsCount: 2,
      amountInr: 150,
      status: 'PENDING',
      mess: { id: MESS_ID, code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block' },
    });
    mockPrisma.messCreditBalance.updateMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.messCreditTransaction.updateMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.messCreditTransaction.findUniqueOrThrow.mockResolvedValueOnce({
      id: TX_ID,
      listingId: LISTING_ID,
      sellerId: PEER_USER_ID,
      buyerId: TEST_USER_ID,
      messId: MESS_ID,
      mealType: 'DINNER',
      creditsCount: 2,
      amountInr: 150,
      status: 'COMPLETED',
      transferredAt: new Date(),
      mess: { id: MESS_ID, code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block' },
      seller: { id: PEER_USER_ID, fullName: 'Diya Menon', regNo: '23BCE1189' },
      buyer: { id: TEST_USER_ID, fullName: 'Aarav Sharma', regNo: '23BCE1042' },
    });

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dining/mess-credits/transactions/${TX_ID}/complete`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.json().transaction.status).toBe('COMPLETED');
    expect(mockPrisma.messCreditBalance.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: PEER_USER_ID, messId: MESS_ID, remainingCredits: { gte: 2 } },
        data: { remainingCredits: { decrement: 2 } },
      })
    );
    expect(mockPrisma.messCreditBalance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { remainingCredits: { increment: 2 } },
      })
    );

    mockPrisma.messCreditTransaction.findMany.mockResolvedValueOnce([
      { id: TX_ID, status: 'COMPLETED', amountInr: 150, creditsCount: 2 },
    ]);
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dining/mess-credits/transactions',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().transactions).toHaveLength(1);
  });

  it('queries the buyer conversation without including other buyers’ messages', async () => {
    mockPrisma.messCreditListing.findUnique.mockResolvedValueOnce({ id: LISTING_ID, sellerId: PEER_USER_ID });
    mockPrisma.messCreditInquiry.findMany.mockResolvedValueOnce([]);
    const response = await app.inject({
      url: `/api/v1/dining/mess-credits/listings/${LISTING_ID}/inquiries`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect(mockPrisma.messCreditInquiry.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        listingId: LISTING_ID,
        OR: [
          { senderId: TEST_USER_ID },
          { senderId: PEER_USER_ID, listing: { inquiries: { some: { senderId: TEST_USER_ID } } } },
        ],
      },
    }));
  });

  it('imports a private timetable snapshot without creating a VTOP session', async () => {
    const user = {
      id: TEST_USER_ID, vitEmail: 'aarav@vitstudent.ac.in', role: 'STUDENT',
      vtopCookiesEncrypted: null, vtopPasswordEncrypted: null,
    };
    mockPrisma.userProfile.findUnique.mockResolvedValue(user);
    const headers = { authorization: 'Bearer ' + studentToken };
    const url = '/api/v1/integration/vtop/timetable/import';
    const payload = {
      semester: 'Winter', slots: [{
        courseCode: 'BCSE302L', courseTitle: 'Database Systems', dayOfWeek: 1,
        startTime: '08:00', endTime: '08:50', slotCode: 'A1', roomCode: 'SJT-301', classType: 'TH',
      }],
    };
    const invalid = await app.inject({ method: 'POST', url, headers, payload: { ...payload, cookies: [] } });
    expect(invalid.statusCode).toBe(400);
    const imported = await app.inject({ method: 'POST', url, headers, payload });
    expect(imported.statusCode).toBe(200);
    expect(imported.json()).toEqual({ imported: true, slotsImported: 1 });
    const write = mockPrisma.vtopTimetableImport.upsert.mock.calls[0]?.[0];
    expect(write).toMatchObject({ where: { userId: TEST_USER_ID }, update: {
      snapshot: { ...payload, source: 'VTOP', capturedAt: expect.any(String) },
    } });
    expect(mockPrisma.userProfile.update).not.toHaveBeenCalled();
    mockPrisma.vtopTimetableImport.findUnique.mockResolvedValueOnce(write.update);
    const feed = await app.inject({ url: '/api/v1/integration/vtop/feeds', headers });
    expect(feed.json()).toMatchObject({
      timetable: { imported: true, state: 'ready', snapshot: payload },
      events: { state: 'not-connected' },
    });
    const status = await app.inject({ url: '/api/v1/integration/vtop/status', headers });
    expect(status.json()).toMatchObject({ connected: false, hasActiveSession: false, savedCredentials: false });
  });

  it('reconnects to the same VTOP portal with its saved session and credentials', async () => {
    const { setVtopLiveAdapterForTest } = await import('../../src/modules/integration/vtop-live.service.js');
    const { encryptVtopSecret } = await import('../../src/modules/integration/vtop-crypto.js');
    const { saveVtopConnection } = await import('../../src/modules/integration/vtop-student-sync.js');
    const cookies = [{ name: 'JSESSIONID', value: 'fixture-session', domain: 'vtop.vit.ac.in', path: '/vtop' }];
    const savedPassword = encryptVtopSecret('fixture-password');
    mockPrisma.userProfile.findUnique.mockResolvedValue({
      id: TEST_USER_ID, supabaseUserId: 'supa-student-1', role: 'STUDENT',
      vitEmail: 'aarav@vitstudent.ac.in', regNo: '23BCE1042', vtopUsername: '23BCE1042',
      vtopPortal: 'VTOP', vtopPasswordEncrypted: savedPassword,
      vtopCookiesEncrypted: saveVtopConnection({ cookies, csrfToken: 'fixture-csrf', registration: '23BCE1042' }),
    });
    const authenticate = vi.fn().mockResolvedValue({ cookies, csrfToken: 'fixture-csrf', events: [] });
    setVtopLiveAdapterForTest({
      authenticateAndFetchEvents: authenticate,
      submitEventRegistration: vi.fn(),
    });
    try {
      const reconnect = { method: 'POST' as const, url: '/api/v1/integration/vtop/connect',
        headers: { authorization: 'Bearer ' + studentToken } };
      const differentAccount = await app.inject({ ...reconnect, payload: { username: '23BCE9999' } });
      expect(differentAccount.statusCode).toBe(400);
      expect(authenticate).not.toHaveBeenCalled();
      const result = await app.inject({ ...reconnect, payload: { username: '23bce1042' } });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({ status: 'CONNECTED', savedCredentials: true });
      expect(authenticate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        username: '23bce1042', cookies, password: 'fixture-password', expectedRegistration: '23BCE1042',
      }));
      expect(mockPrisma.userProfile.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ vtopPasswordEncrypted: savedPassword }),
      }));
    } finally {
      setVtopLiveAdapterForTest(null);
    }
  });

  it('keeps a VTOP challenge bound to its owner and ends the attempt if VTOP returns another image', async () => {
    const { setVtopLiveAdapterForTest } = await import('../../src/modules/integration/vtop-live.service.js');
    const { encryptVtopSecret } = await import('../../src/modules/integration/vtop-crypto.js');
    const student = {
      id: TEST_USER_ID, supabaseUserId: 'supa-student-1', role: 'STUDENT',
      vitEmail: 'aarav@vitstudent.ac.in', vtopUsername: '23BCE1042',
      vtopPortal: 'VTOP', vtopPasswordEncrypted: encryptVtopSecret('stored-test-password'),
    };
    mockPrisma.userProfile.findUnique.mockResolvedValue(student);
    const authenticate = vi.fn(async () => ({
      cookies: [], csrfToken: 'fixture', events: [],
      captchaRequired: { captchaDataUrl: 'data:image/png;base64,AAAA' },
    }));
    setVtopLiveAdapterForTest({ authenticateAndFetchEvents: authenticate, submitEventRegistration: vi.fn() });
    const connect = { method: 'POST' as const, url: '/api/v1/integration/vtop/connect',
      headers: { authorization: 'Bearer ' + studentToken } };
    try {
      const first = (await app.inject({ ...connect, payload: { username: student.vtopUsername } })).json();
      expect(first.status).toBe('CAPTCHA_REQUIRED');
      const background = await app.inject({ ...connect, url: '/api/v1/integration/vtop/sync-events' });
      expect(background.statusCode).toBe(409);
      expect(background.json().error.code).toBe('VTOP_CHALLENGE_PENDING');

      mockPrisma.userProfile.findUnique.mockResolvedValue({ ...student, id: 'different-vitsy-account' });
      const wrongAccount = await app.inject({ ...connect, payload: { challengeId: first.challengeId, captcha: 'AbC1' } });
      expect(wrongAccount.statusCode).toBe(409);
      expect(authenticate).toHaveBeenCalledTimes(1);
      mockPrisma.userProfile.findUnique.mockResolvedValue(student);
      const final = await app.inject({ ...connect, payload: { challengeId: first.challengeId, captcha: 'AbC1' } });
      expect(final.statusCode).toBe(409);
      expect(final.json().error.code).toBe('VTOP_PORTAL_CONTINUATION');
      expect(final.json()).not.toHaveProperty('challengeId');
      expect(authenticate).toHaveBeenLastCalledWith(expect.objectContaining({ captcha: 'AbC1', password: 'stored-test-password' }));
      const replay = await app.inject({ ...connect, payload: { challengeId: first.challengeId, captcha: 'AbC1' } });
      expect(replay.json().error.code).toBe('VTOP_CHALLENGE_EXPIRED');
      expect(authenticate).toHaveBeenCalledTimes(2);
      expect(mockPrisma.userProfile.update).not.toHaveBeenCalled();
    } finally {
      setVtopLiveAdapterForTest(null);
    }
  });

  it('syncs both VTOP feeds for one account and keeps registration on VTOP', async () => {
    const { setVtopLiveAdapterForTest } = await import('../../src/modules/integration/vtop-live.service.js');
    const token = await createTestJwt('supa-student-1', 'aarav@vitstudent.ac.in');
    const EVENT_ID = '66666666-6666-4666-8666-666666666666';

    const submitSpy = vi.fn(async () => ({
      confirmed: true,
      message: 'Registration submitted to VTOP and synced locally.',
    }));

    const capturedAt = '2026-12-09T08:00:00Z';
    const event = {
      id: 'EVT-901', title: 'VTOP Live Hackathon', organizer: 'IEEE', venue: 'Anna Auditorium',
      eventDate: '10-Dec-2026', eventTime: null, registrationDate: null,
    };
    const timetable = {
      source: 'VTOP' as const, version: 1, semester: 'Winter Semester', capturedAt,
      slots: [{
        courseCode: 'BCSE302L', courseTitle: 'Database Systems', slotCode: 'A1', classType: 'TH',
        dayOfWeek: 3, startTime: '08:00', endTime: '08:50', roomCode: 'PRP354',
      }],
    };
    const availability = { registration: '23BCE1042', events: { source: 'VTOP', version: 1, capturedAt, events: [event] }, timetable };
    const authenticate = vi.fn(async ({ captcha, cookies, expectedRegistration }) => {
      expect(expectedRegistration).toBe('23BCE1042');
      if (cookies?.[0]?.value === 'vtop-sess-2' && !captcha) {
        return { cookies, csrfToken: 'csrf-2', events: [], studentCapture: {
          events: { ...availability.events, events: [] }, timetable: null,
        } };
      }
      if (!captcha) {
        return {
          cookies: [{ name: 'JSESSIONID', value: 'vtop-sess-1' }],
          csrfToken: 'csrf-1',
          events: [],
          captchaRequired: { captchaDataUrl: 'data:image/png;base64,AAAA' },
        };
      }
      expect(captcha).toBe('AB12CD');
      return {
        cookies: [{ name: 'JSESSIONID', value: 'vtop-sess-2' }],
        csrfToken: 'csrf-2',
        events: [],
        studentCapture: availability,
      };
    });
    const directRegisterSpy = vi.fn(async ({ eventId, title }) => {
      expect(eventId).toBe('EVT-901');
      expect(title).toBe('VTOP Live Hackathon');
      return { registered: true, alreadyRegistered: false, message: 'Registered on VTOP.' };
    });
    const calendar = { source: 'VTOP' as const, capturedAt, semester: 'Winter Semester 2026-27', semesterId: 'winter',
      classGroup: 'General', classGroupId: 'G', months: [{ month: '2026-12', days: [{ date: '2026-12-12', details: ['Instructional day'] }] }] };
    const captureCalendar = vi.fn(async () => ({ state: 'ready' as const, calendar }));
    setVtopLiveAdapterForTest({
      authenticateAndFetchEvents: authenticate,
      submitEventRegistration: submitSpy,
      registerDirectVtopEvent: directRegisterSpy,
      readAcademicCalendar: captureCalendar,
    });

    try {
      // Step 1: initiate connect -> returns CAPTCHA_REQUIRED
      const step1 = await app.inject({
        method: 'POST',
        url: '/api/v1/integration/vtop/connect',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          username: 'student-login-alias',
          password: 'vtop-secret-password',
          saveCredentials: true,
          portal: 'VTOP',
        },
      });
      expect(step1.statusCode).toBe(200);
      const step1Body = step1.json();
      expect(step1Body.status).toBe('CAPTCHA_REQUIRED');
      expect(step1Body.challengeId).toBeTruthy();
      expect(step1Body).toMatchObject({ username: 'student-login-alias', portal: 'VTOP' });

      const changedLogin = await app.inject({
        method: 'POST', url: '/api/v1/integration/vtop/connect', headers: { authorization: `Bearer ${token}` },
        payload: { username: 'another-login', challengeId: step1Body.challengeId, captcha: 'AB12CD', portal: 'VTOP' },
      });
      expect(changedLogin.statusCode).toBe(400);
      expect(changedLogin.json().error.message).toContain('previous login');

      const step2 = await app.inject({
        method: 'POST',
        url: '/api/v1/integration/vtop/connect',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          challengeId: step1Body.challengeId,
          captcha: 'AB12CD',
        },
      });
      expect(step2.statusCode).toBe(200);
      expect(step2.json()).toMatchObject({
        status: 'CONNECTED',
        savedCredentials: true,
        syncedEventsCount: 1,
        syncedTimetableSlots: 1,
      });
      expect(authenticate).toHaveBeenLastCalledWith(expect.objectContaining({
        password: 'vtop-secret-password', csrfToken: 'csrf-1',
      }));

      mockPrisma.campusEvent.findMany.mockResolvedValueOnce([]);
      const publicFeed = await app.inject({ method: 'GET', url: '/api/v1/events' });
      expect(publicFeed.statusCode).toBe(200);
      expect(mockPrisma.campusEvent.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({ OR: [{ externalSource: null }, { externalSource: { not: 'VTOP' } }] }),
      }));

      expect(mockPrisma.campusEvent.upsert).not.toHaveBeenCalled();
      const record = mockPrisma.userProfile.update.mock.lastCall![0].data;
      let student = {
        id: TEST_USER_ID, supabaseUserId: 'supa-student-1', vitEmail: 'aarav@vitstudent.ac.in',
        fullName: 'Aarav Sharma', role: 'STUDENT', ...record,
      };
      mockPrisma.userProfile.findUnique.mockResolvedValue(student);
      const feedsUrl = '/api/v1/integration/vtop/feeds';
      const headers = { authorization: `Bearer ${token}` };
      const feeds = await app.inject({ method: 'GET', url: feedsUrl, headers });
      expect(feeds.statusCode).toBe(200);
      expect(feeds.headers['cache-control']).toBe('private, no-store');
      expect(feeds.json()).toEqual({
        events: { state: 'ready', snapshot: availability.events },
        timetable: { state: 'ready', snapshot: timetable },
      });
      expect((await app.inject({ method: 'GET', url: feedsUrl })).statusCode).toBe(401);

      const calendarUrl = '/api/v1/integration/vtop/calendar';
      expect((await app.inject({ method: 'GET', url: calendarUrl })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: calendarUrl, headers })).json()).toEqual({ state: 'empty', canSync: true });
      const syncCalendar = { method: 'POST', url: calendarUrl + '/sync', headers, payload: {} } as const;
      const preCalendarAuthCalls = authenticate.mock.calls.length;
      const syncedCalendar = await app.inject(syncCalendar);
      expect(syncedCalendar.statusCode).toBe(200);
      expect(syncedCalendar.json()).toEqual({ state: 'ready', calendar });
      student = { ...student, ...mockPrisma.userProfile.update.mock.lastCall![0].data };
      mockPrisma.userProfile.findUnique.mockResolvedValue(student);
      expect((await app.inject({ method: 'GET', url: calendarUrl, headers })).json()).toEqual({ state: 'ready', calendar });
      expect((await app.inject(syncCalendar)).json()).toEqual({ state: 'ready', calendar });
      expect(captureCalendar).toHaveBeenCalledTimes(1);
      expect(authenticate).toHaveBeenCalledTimes(preCalendarAuthCalls);

      const directRegistrationRequest = {
        method: 'POST',
        url: '/api/v1/integration/vtop/events/register',
        headers,
        payload: { eventId: 'EVT-901', title: 'VTOP Live Hackathon' },
      } as const;
      directRegisterSpy.mockResolvedValueOnce({ registered: false, alreadyRegistered: false, message: 'Unverified' });
      const unverified = await app.inject(directRegistrationRequest);
      expect(unverified.statusCode).toBe(409);
      expect((await app.inject({ method: 'GET', url: feedsUrl, headers })).json().events.snapshot.events).toEqual([event]);

      const directReg = await app.inject(directRegistrationRequest);
      expect(directReg.statusCode).toBe(200);
      expect(directReg.json()).toMatchObject({
        registered: true,
        alreadyRegistered: false,
        eventId: 'EVT-901',
        title: 'VTOP Live Hackathon',
        message: 'Registered on VTOP.',
      });
      expect(directRegisterSpy).toHaveBeenCalledTimes(2);
      const afterRegRecord = mockPrisma.userProfile.update.mock.lastCall![0].data;
      student = { ...student, ...afterRegRecord };
      mockPrisma.userProfile.findUnique.mockResolvedValue(student);
      expect((await app.inject({ method: 'GET', url: feedsUrl, headers })).json().events.snapshot.events[0]).toMatchObject({
        id: 'EVT-901',
        registered: true,
      });

      const refreshed = await app.inject({ method: 'POST', url: '/api/v1/integration/vtop/sync-events', headers });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json()).toMatchObject({ status: 'CONNECTED', syncedEventsCount: 0, syncedTimetableSlots: null });
      const refreshRecord = mockPrisma.userProfile.update.mock.lastCall![0].data;
      mockPrisma.userProfile.findUnique.mockResolvedValue({ ...student, ...refreshRecord });
      expect((await app.inject({ method: 'GET', url: feedsUrl, headers })).json()).toEqual({
        events: { state: 'ready', snapshot: { ...availability.events, events: [] } },
        timetable: { state: 'unavailable', snapshot: timetable },
      });
      expect((await app.inject({ method: 'GET', url: calendarUrl, headers })).json()).toEqual({ state: 'ready', calendar });

      const otherToken = await createTestJwt('supa-student-2', 'second@vitstudent.ac.in');
      mockPrisma.userProfile.findUnique.mockResolvedValueOnce({
        id: '22222222-2222-4222-8222-222222222222', supabaseUserId: 'supa-student-2',
        role: 'STUDENT', vitEmail: 'second@vitstudent.ac.in', vtopCookiesEncrypted: null,
      });
      expect((await app.inject({ method: 'GET', url: feedsUrl, headers: { authorization: `Bearer ${otherToken}` } })).json())
        .toEqual({ events: { state: 'not-connected', snapshot: null }, timetable: { state: 'not-connected', snapshot: null } });

      mockPrisma.campusEvent.findUnique.mockResolvedValue({
        id: EVENT_ID,
        title: 'VTOP Live Hackathon',
        venue: 'Anna Auditorium',
        capacity: 200,
        endsAt: new Date(Date.now() + 97200000),
        isInternalRegistration: true,
        externalSource: 'VTOP',
        externalEventId: 'vtop-EVT-901',
        registrationUrl: 'https://vtop.vit.ac.in/vtop/events/register',
        vtopActionPayload: {
          actionUrl: 'https://vtop.vit.ac.in/vtop/events/register',
          method: 'POST',
          params: { eventId: 'EVT-901' },
        },
      });
      const regRes = await app.inject({
        method: 'POST',
        url: `/api/v1/events/${EVENT_ID}/register`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(regRes.statusCode).toBe(409);
      expect(regRes.json().error.message).toContain('Open VTOP');
      expect(submitSpy).not.toHaveBeenCalled();
      expect(mockPrisma.eventRegistration.upsert).not.toHaveBeenCalled();

      // Step 4: Clear saved VTOP credentials
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/integration/vtop/credentials',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json()).toEqual({ cleared: true });
    } finally {
      setVtopLiveAdapterForTest(null);
    }
  });

  it('broadcasts uploaded shared notes to all other users and serves newest notes first', async () => {
    mockPrisma.course.upsert.mockResolvedValue({
      id: COURSE_ID,
      code: 'BCSE302L',
      title: 'Database Systems',
    });
    const createdAt = new Date();
    mockPrisma.sharedNote.create.mockResolvedValue({
      id: 'note-new',
      uploaderId: TEST_USER_ID,
      courseId: COURSE_ID,
      facultyName: 'Dr. Kavitha Nair',
      title: 'Module 4 Transactions',
      moduleTag: 'Module 4',
      fileUrl: 'https://example.com/bcse302l-mod4.pdf',
      upvoteCount: 0,
      createdAt,
      course: { id: COURSE_ID, code: 'BCSE302L', title: 'Database Systems' },
      uploader: { id: TEST_USER_ID, fullName: 'Aarav Sharma' },
    });
    mockPrisma.timetableSlot.findMany.mockResolvedValue([]);
    mockPrisma.userProfile.findMany.mockResolvedValue([
      { id: PEER_USER_ID, vtopCookiesEncrypted: null },
      { id: '33333333-3333-4333-8333-333333333333', vtopCookiesEncrypted: null },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/academics/notes',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: {
        courseCode: 'bcse302l',
        facultyName: 'Dr. Kavitha Nair',
        title: 'Module 4 Transactions',
        moduleTag: 'Module 4',
        fileUrl: 'https://example.com/bcse302l-mod4.pdf',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().note).toMatchObject({ id: 'note-new', title: 'Module 4 Transactions' });
    expect(storedNotifications).toHaveLength(2);
    expect(storedNotifications.every((n) => n.eventType === 'NOTE_UPLOADED' && n.surface === 'HOME_PUSH')).toBe(true);

    mockPrisma.sharedNote.findMany.mockResolvedValue([res.json().note]);
    const listRes = await app.inject({ method: 'GET', url: '/api/v1/academics/notes' });
    expect(listRes.statusCode).toBe(200);
    expect(mockPrisma.sharedNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { upvoteCount: 'desc' }],
      })
    );
    expect(listRes.json().notes[0]?.title).toBe('Module 4 Transactions');

    // Uploader can add or update the course name (e.g., Principles of Sociology) on an existing note.
    mockPrisma.sharedNote.findUnique.mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      uploaderId: TEST_USER_ID,
      fileUrl: 'https://example.com/bcse302l-mod4.pdf',
      course: { id: COURSE_ID, code: 'BHUM106L', title: 'BHUM106L' },
    });
    mockPrisma.course.upsert.mockResolvedValue({
      id: COURSE_ID,
      code: 'BHUM106L',
      title: 'Principles of Sociology',
    });
    mockPrisma.sharedNote.update.mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      uploaderId: TEST_USER_ID,
      courseId: COURSE_ID,
      facultyName: 'Abhijeet DasGupta',
      title: 'Institution',
      moduleTag: null,
      fileUrl: 'https://example.com/bcse302l-mod4.pdf',
      upvoteCount: 0,
      createdAt,
      course: { id: COURSE_ID, code: 'BHUM106L', title: 'Principles of Sociology' },
      uploader: { id: TEST_USER_ID, fullName: 'Aarav Sharma' },
      votes: [],
    });
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/academics/notes/44444444-4444-4444-8444-444444444444',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { courseCode: 'BHUM106L', courseTitle: 'Principles of Sociology' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(mockPrisma.course.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { code: 'BHUM106L' },
      update: { title: 'Principles of Sociology' },
    }));
    expect(patchRes.json().note.course.title).toBe('Principles of Sociology');

    // Only the uploader can delete their note.
    mockPrisma.sharedNote.findUnique.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
      uploaderId: PEER_USER_ID,
      fileUrl: 'https://example.com/peer-note.pptx',
    });
    const forbiddenDel = await app.inject({
      method: 'DELETE',
      url: '/api/v1/academics/notes/33333333-3333-4333-8333-333333333333',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(forbiddenDel.statusCode).toBe(403);
    expect(mockPrisma.sharedNote.delete).not.toHaveBeenCalled();

    mockPrisma.sharedNote.findUnique.mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      uploaderId: TEST_USER_ID,
      fileUrl: 'https://example.com/bcse302l-mod4.pdf',
    });
    mockPrisma.sharedNote.delete.mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' });
    const ownerDel = await app.inject({
      method: 'DELETE',
      url: '/api/v1/academics/notes/44444444-4444-4444-8444-444444444444',
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(ownerDel.statusCode).toBe(200);
    expect(ownerDel.json()).toEqual({ deleted: true, id: '44444444-4444-4444-8444-444444444444' });
    expect(mockPrisma.sharedNote.delete).toHaveBeenCalledWith({ where: { id: '44444444-4444-4444-8444-444444444444' } });
  });
});
