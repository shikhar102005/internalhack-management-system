import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectChotaDhobiForUser,
  fetchLaundryProviderQrImage,
  getChotaDhobiForUser,
  getChotaDhobiQrForUser,
  parseChotaDhobiDashboardHtml,
  setChotaDhobiAdapterForTest,
  submitChotaDhobiWashForUser,
  verifiedLaundryQr,
} from '../../src/modules/services/chota-dhobi.service.js';
import { encryptVtopSecret } from '../../src/modules/integration/vtop-crypto.js';
import { Errors } from '../../src/lib/errors.js';

const mockUpdate = vi.fn();
const mockDispatchNotification = vi.fn().mockResolvedValue(undefined);

vi.mock('../../src/lib/prisma.js', () => ({
  getPrisma: () => ({
    userProfile: {
      update: mockUpdate,
    },
  }),
}));

vi.mock('../../src/modules/notifications/notification.service.js', () => ({
  dispatchNotification: (...args: unknown[]) => mockDispatchNotification(...args),
}));

describe('Chota Dhobi Integration Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setChotaDhobiAdapterForTest(null);
  });

  it('requires submitted QR URLs to use the configured laundry portal', async () => {
    await expect(getChotaDhobiQrForUser({} as never, {
      qrUrl: 'https://example.com/qr',
    })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('fetches the provider QR without sending the student’s portal credentials', async () => {
    const fetchImage = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 502 }));
    try {
      const image = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=synthetic';
      await expect(fetchLaundryProviderQrImage(new URL(image))).resolves.toBeNull();
      expect(fetchImage).toHaveBeenCalledWith(new URL(image), expect.objectContaining({
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      }));
      expect(fetchImage.mock.calls[0]?.[1]?.headers).toBeUndefined();
      await expect(fetchLaundryProviderQrImage(new URL(image.replace('api.qrserver.com', 'other.example')))).resolves.toBeNull();
      await expect(fetchLaundryProviderQrImage(new URL(image.replace('create-qr-code', 'unexpected-path')))).resolves.toBeNull();
      expect(fetchImage).toHaveBeenCalledTimes(1);
    } finally {
      fetchImage.mockRestore();
    }
  });

  it('refuses order numbers outside the connected student’s current wash orders', async () => {
    const user = { autofillData: { chotaDhobi: {
      applicationNumber: '25BBS0123',
      snapshot: { createdWashes: [{ orderNo: '111111' }] },
    } } };
    await expect(getChotaDhobiQrForUser(user as never, { orderNo: '222222' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects placeholder SVGs and raster images without a scannable QR', async () => {
    const { default: sharp } = await import('sharp');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><path d="M10 20h60M10 40h60M10 60h60" stroke="black" stroke-width="8"/></svg>');
    const png = await sharp(svg).flatten({ background: '#fff' }).png().toBuffer();
    await expect(verifiedLaundryQr('data:image/svg+xml;base64,' + svg.toString('base64'))).resolves.toBeNull();
    await expect(verifiedLaundryQr('data:image/png;base64,' + png.toString('base64'))).resolves.toBeNull();
  });

  it('asks the student to reconnect when a saved laundry password cannot be recovered', async () => {
    const user = { autofillData: { chotaDhobi: { applicationNumber: '25BBS0123', passwordEncrypted: 'invalid' } } };
    await expect(getChotaDhobiForUser(user as never, true)).rejects.toMatchObject({
      statusCode: 409,
      code: 'LAUNDRY_SESSION_EXPIRED',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('does not submit a second wash if Chota Dhobi failed to confirm the first', async () => {
    const cookies = [{ name: 'session', value: 'example' }];
    const submitWash = vi.fn().mockRejectedValue(Errors.serviceUnavailable('No confirmation received.'));
    const loginAndFetch = vi.fn();
    setChotaDhobiAdapterForTest({
      loginAndFetch, submitWash, fetchDashboard: async () => null,
      fetchQrCode: async () => ({ qrImageDataUrl: null, cookies: [] }),
    });
    const user = { autofillData: { chotaDhobi: {
      applicationNumber: '25BBS0123',
      passwordEncrypted: encryptVtopSecret('test-password'),
      cookiesEncrypted: encryptVtopSecret(JSON.stringify(cookies)),
    } } };
    await expect(submitChotaDhobiWashForUser(user as never, { clothesCount: 8 })).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(submitWash).toHaveBeenCalledTimes(1);
    expect(loginAndFetch).not.toHaveBeenCalled();
  });

  it('parses student wash balance, room, and My Wash Orders table from Chota Dhobi HTML', () => {
    const html = `
      <html>
        <body>
          <h3>Shikhar Pandey</h3>
          <div>Hostel: MH-Q 412 | Remaining Wash: 35 | Total Washes: 40</div>
          <form action="/student/wash/book" method="post">
            <input type="number" name="clothes_count" />
          </form>
          <table>
            <thead>
              <tr><th>Sl. No</th><th>Order No</th><th>Clothes</th><th>Status</th><th>QR Code</th><th>Date</th></tr>
            </thead>
            <tbody>
              <tr><td>1</td><td>289365</td><td>8</td><td>Order_created</td><td><a href="/student/view_qr/289365">View QR</a></td><td>10-12-2026</td></tr>
              <tr><td>2</td><td>282739</td><td>11</td><td>Dispatched</td><td></td><td>07-12-2026</td></tr>
            </tbody>
          </table>
        </body>
      </html>
    `;
    const parsed = parseChotaDhobiDashboardHtml(html, '25BBS0123');
    expect(parsed.applicationNumber).toBe('25BBS0123');
    expect(parsed.studentName).toBe('Shikhar Pandey');
    expect(parsed.washesRemaining).toBe('35');
    expect(parsed.totalWashes).toBe('40');
    expect(parsed.washFormAction).toBe('/student/wash/book');
    expect(parsed.washes).toHaveLength(2);
    expect(parsed.washes[0]?.orderNo).toBe('289365');
    expect(parsed.washes[0]?.clothesCount).toBe('8');
    expect(parsed.washes[0]?.status).toBe('Order_created');
    expect(parsed.washes[0]?.qrUrl).toBe('https://vitvellore.reussis.com/student/view_qr/289365');
    expect(parsed.washes[0]?.date).toBe('10-12-2026');
    expect(parsed.washes[1]?.status).toBe('Dispatched');
  });

  it('saves encrypted Chota Dhobi credentials once and never exposes plaintext password', async () => {
    setChotaDhobiAdapterForTest({
      loginAndFetch: async ({ applicationNumber }) => ({
        cookies: [{ name: 'ci_session', value: 'abc123', domain: 'vitvellore.reussis.com', path: '/' }],
        dashboard: {
          applicationNumber,
          studentName: 'Shikhar Pandey',
          washesRemaining: '12',
          totalWashes: '20',
          inProgress: [],
          createdWashes: [],
          washHistory: [],
          washes: [],
          capturedAt: '2026-12-10T09:00:00.000Z',
        },
      }),
      fetchDashboard: async () => null,
      fetchQrCode: async () => ({ qrImageDataUrl: null, cookies: [] }),
      submitWash: async () => ({ ok: true, message: 'OK', cookies: [] }),
    });

    const user = { id: 'u1', regNo: '25BBS0123', autofillData: {} } as Record<string, unknown>;
    const connected = await connectChotaDhobiForUser(user as never, {
      applicationNumber: '25BBS0123',
      password: 'adm-secret-password',
      saveCredentials: true,
    });

    expect(connected.connected).toBe(true);
    expect(connected.savedCredentials).toBe(true);
    expect(JSON.stringify(connected)).not.toContain('adm-secret-password');
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
      })
    );

    const savedPayload = mockUpdate.mock.calls[0]?.[0]?.data?.autofillData;
    expect(savedPayload.chotaDhobi.passwordEncrypted).toBeTruthy();
    expect(savedPayload.chotaDhobi.passwordEncrypted).not.toContain('adm-secret-password');

    const status = await getChotaDhobiForUser({ ...user, autofillData: savedPayload } as never, false);
    expect(status.connected).toBe(true);
    expect(status.savedCredentials).toBe(true);
    expect(JSON.stringify(status)).not.toContain('adm-secret-password');
  });

  it('submits a wash request using saved encrypted credentials and dispatches notification', async () => {
    const loginAndFetch = vi.fn().mockResolvedValue({
      cookies: [{ name: 'ci_session', value: 'fresh', domain: 'vitvellore.reussis.com', path: '/' }],
      dashboard: {
        applicationNumber: '25BBS0123',
        washesRemaining: '12',
        inProgress: [],
        createdWashes: [],
        washHistory: [],
        washes: [],
        capturedAt: '2026-12-10T09:00:00.000Z',
      },
    });
    const submitWash = vi.fn().mockResolvedValue({
      ok: true,
      message: 'Wash #44 booked for 9 clothes.',
      cookies: [{ name: 'ci_session', value: 'fresh', domain: 'vitvellore.reussis.com', path: '/' }],
      dashboard: {
        applicationNumber: '25BBS0123',
        washesRemaining: '11',
        inProgress: [],
        createdWashes: [{ id: 'wash-1', date: '10-12-2026', status: 'Pending', clothesCount: '9' }],
        washHistory: [],
        washes: [{ id: 'wash-1', date: '10-12-2026', status: 'Pending', clothesCount: '9' }],
        capturedAt: '2026-12-10T09:05:00.000Z',
      },
    });

    setChotaDhobiAdapterForTest({
      loginAndFetch,
      fetchDashboard: async () => null,
      fetchQrCode: async () => ({ qrImageDataUrl: null, cookies: [] }),
      submitWash,
    });

    const user = { id: 'u1', regNo: '25BBS0123', autofillData: {} } as Record<string, unknown>;
    await connectChotaDhobiForUser(user as never, {
      applicationNumber: '25BBS0123',
      password: 'adm-secret-password',
      saveCredentials: true,
    });

    const savedAutofill = mockUpdate.mock.calls[0]?.[0]?.data?.autofillData;
    const washRes = await submitChotaDhobiWashForUser(
      { ...user, autofillData: savedAutofill } as never,
      { clothesCount: 9, washType: 'Normal Wash', remarks: 'White shirts' }
    );

    expect(washRes.ok).toBe(true);
    expect(washRes.message).toContain('Wash #44 booked');
    expect(washRes.dashboard?.washesRemaining).toBe('11');
    expect(mockDispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        module: 'SERVICES',
        eventType: 'CHOTA_DHOBI_WASH',
      })
    );
  });
});
