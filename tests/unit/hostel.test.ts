import { describe, expect, it, vi } from 'vitest';
import { buildHostelNotification } from '../../src/modules/hostel/hostel.service.js';
import {
  deliverOutboxRecord,
  registerHostelOutboxWorker,
} from '../../src/modules/hostel/outbox.worker.js';
import {
  checkWhatsAppGroupMember,
  createNotificationChannel,
  DeferredWhatsAppDelivery,
  normalizeHostelWhatsAppPhone,
  UnconfirmedWhatsAppDelivery,
  type NotificationChannel,
} from '../../src/modules/hostel/notification-channel.js';
import { env, loadEnv } from '../../src/config/env.js';

describe('Hostel requests and notification outbox', () => {
  it.each([
    ['09876 543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['0091 98765 43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+44 7700 900123', '+447700900123'],
  ])('formats %s as %s for membership checks', (input, expected) => {
    expect(normalizeHostelWhatsAppPhone(input)).toBe(expected);
  });

  it('bounds a transient membership lookup to one formatted-phone request', async () => {
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = 'http://sender.example/';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    const check = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    try {
      await expect(checkWhatsAppGroupMember({ target: 'maintenance', phone: '09876543210' })).rejects.toThrow();
      expect(check).toHaveBeenCalledTimes(1);
      expect(check.mock.calls.every(([url, options]) =>
        url === 'http://sender.example/groups/maintenance/check-member' &&
        options?.body === JSON.stringify({ phone: '+919876543210' }))).toBe(true);
    } finally {
      check.mockRestore();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('maps cleaning and maintenance requests to their WhatsApp targets', () => {
    expect(
      buildHostelNotification({
        type: 'CLEANING',
        roomNumber: '312',
        hostelBlock: 'Block A',
      })
    ).toEqual({
      target: 'cleaning',
      text: 'Room cleaning required: Block A, Room 312',
    });

    expect(
      buildHostelNotification({
        type: 'MAINTENANCE',
        roomNumber: '312',
        category: 'ELECTRICAL',
        description: 'Broken light',
        imageUrl: 'https://storage.example/photo.jpg',
      })
    ).toEqual({
      target: 'maintenance',
      text: 'Maintenance required | Room 312 | Issue: ELECTRICAL | Details: Broken light',
      imageUrl: 'https://storage.example/photo.jpg',
    });

    expect(
      buildHostelNotification({
        type: 'MAINTENANCE',
        roomNumber: '312',
        hostelBlock: 'Block A',
        category: 'ELECTRICAL',
        description: 'Broken light',
      })
    ).toEqual({
      target: 'maintenance',
      text: 'Maintenance required | Block A, Room 312 | Issue: ELECTRICAL | Details: Broken light',
    });

    expect(buildHostelNotification({ type: 'CLEANING', roomNumber: '312' })).toEqual({
      target: 'cleaning',
      text: 'Room cleaning required: 312',
    });
  });

  it('posts the expected sender payload with the shared secret', async () => {
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    env.WHATSAPP_SENDER_URL = 'http://sender.example/';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    const fetcher: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return Response.json({ messageId: 'outbound-1', status: 'confirmed' }, { status: 202 });
    };

    try {
      await createNotificationChannel(fetcher).send({
        target: 'cleaning',
        text: 'Room cleaning required: 312',
      });
    } finally {
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }

    expect(capturedUrl).toBe('http://sender.example/send');
    expect(capturedInit?.headers).toEqual({
      'content-type': 'application/json',
      'x-secret': 'test-secret',
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      target: 'cleaning',
      text: 'Room cleaning required: 312',
    });
  });

  it('gives a photo upload more time than a text delivery', async () => {
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = 'http://sender.example/';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const channel = createNotificationChannel(async () => Response.json({ messageId: 'outbound-1', status: 'confirmed' }, { status: 202 }));
    try {
      await channel.send({ target: 'maintenance', text: 'Test maintenance request' });
      await channel.send({
        target: 'maintenance', text: 'Test maintenance request', imageUrl: 'https://storage.example/photo.jpg',
      });
      expect(timeout.mock.calls.map(([duration]) => duration)).toEqual([52_000, 55_000]);
    } finally {
      timeout.mockRestore();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('requires sender settings in production without defaulting either value', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow();
    expect(
      loadEnv({
        NODE_ENV: 'production',
        WHATSAPP_SENDER_URL: 'https://sender.example',
        WHATSAPP_SENDER_SECRET: 'configured-secret-for-test-only-32',
      }).WHATSAPP_SENDER_SECRET
    ).toBe('configured-secret-for-test-only-32');
  });

  it('schedules each retry separately and marks the last failed attempt terminal', async () => {
    const channel: NotificationChannel = {
      send: vi.fn().mockRejectedValue(new Error('sender unavailable')),
      checkDelivery: vi.fn(),
    };
    const updateOutbox = vi.fn(async (_id: string, data: { status: string }) => {
      void data;
    });

    for (const attempts of [0, 1, 2]) {
      await deliverOutboxRecord(
        {
          id: 'outbox-1',
          channel: 'whatsappGroup',
          payload: { target: 'cleaning', text: 'Room cleaning required: 312' },
          attempts,
        },
        channel,
        updateOutbox
      );
      expect(channel.send).toHaveBeenCalledTimes(attempts + 1);
    }

    expect(channel.send).toHaveBeenCalledTimes(3);
    expect(updateOutbox.mock.calls.map(([id, data]) => [id, data.status])).toEqual([
      ['outbox-1', 'PENDING'],
      ['outbox-1', 'PENDING'],
      ['outbox-1', 'FAILED'],
    ]);
    expect(updateOutbox.mock.calls[0]?.[1]).toMatchObject({ nextAttemptAt: expect.any(Date) });
    expect(updateOutbox.mock.calls[2]?.[1]).not.toHaveProperty('nextAttemptAt');
  });

  it('uses a fresh photo URL for queued maintenance and propagates persistence failures', async () => {
    const channel: NotificationChannel = {
      send: vi.fn().mockResolvedValue({ messageId: 'outbound-1', status: 'confirmed' }),
      checkDelivery: vi.fn(),
    };
    const updateOutbox = vi.fn().mockRejectedValue(new Error('database unavailable'));
    const signPhoto = vi.fn().mockResolvedValue('https://storage.example/fresh.jpg');

    await expect(deliverOutboxRecord(
      {
        id: 'outbox-with-photo',
        channel: 'whatsappGroup',
        attempts: 1,
        photoPath: 'hostel/user/photo.jpg',
        payload: { target: 'maintenance', text: 'Maintenance requested', imageUrl: 'https://storage.example/old.jpg' },
      },
      channel,
      updateOutbox,
      signPhoto
    )).rejects.toThrow('database unavailable');
    expect(signPhoto).toHaveBeenCalledWith('hostel/user/photo.jpg');
    expect(channel.send).toHaveBeenCalledWith(expect.objectContaining({ imageUrl: 'https://storage.example/fresh.jpg' }));
    expect(updateOutbox).toHaveBeenCalledExactlyOnceWith('outbox-with-photo', expect.objectContaining({ status: 'SENT' }));
  });

  it('marks successful outbox delivery as sent', async () => {
    const channel: NotificationChannel = {
      send: vi.fn().mockResolvedValue({ messageId: 'outbound-1', status: 'confirmed' }),
      checkDelivery: vi.fn(),
    };
    const updateOutbox = vi.fn(async () => {});

    await deliverOutboxRecord(
      {
        id: 'outbox-2',
        channel: 'whatsappGroup',
        payload: { target: 'maintenance', text: 'Maintenance required | Room 312' },
        attempts: 0,
      },
      channel,
      updateOutbox
    );

    expect(channel.send).toHaveBeenCalledOnce();
    expect(updateOutbox).toHaveBeenCalledWith(
      'outbox-2',
      expect.objectContaining({ attempts: 1, status: 'SENT', sentAt: expect.any(Date) })
    );
  });

  it('keeps an unacknowledged message pending and checks the original reference without sending again', async () => {
    const channel: NotificationChannel = {
      send: vi.fn().mockResolvedValue({ messageId: 'outbound-1', status: 'awaiting_confirmation' }),
      checkDelivery: vi.fn().mockRejectedValueOnce(new Error('temporary outage')).mockResolvedValueOnce('confirmed'),
    };
    const record = { id: 'job', channel: 'whatsappGroup', payload: { target: 'cleaning', text: 'Room cleaning required' }, attempts: 0 };
    const update = vi.fn();
    await deliverOutboxRecord(record, channel, update);
    expect(update).toHaveBeenLastCalledWith('job', expect.objectContaining({ status: 'PENDING', whatsappMessageId: 'outbound-1' }));
    expect(update.mock.lastCall?.[1].nextAttemptAt.getTime() - Date.now()).toBeLessThanOrEqual(5_000);
    const pending = { ...record, whatsappMessageId: 'outbound-1', attempts: 1 };
    await deliverOutboxRecord(pending, channel, update);
    expect(update).toHaveBeenLastCalledWith('job', expect.objectContaining({ status: 'PENDING' }));
    expect(update.mock.lastCall?.[1].nextAttemptAt.getTime() - Date.now()).toBeLessThanOrEqual(12_000);
    await deliverOutboxRecord(pending, channel, update);
    expect(update).toHaveBeenLastCalledWith('job', expect.objectContaining({ status: 'SENT' }));
    expect(channel.send).toHaveBeenCalledOnce();
    expect(channel.checkDelivery).toHaveBeenCalledWith('cleaning', 'outbound-1');
  });

  it('stops checking an expired receipt without sending again', async () => {
    const channel: NotificationChannel = {
      send: vi.fn(), checkDelivery: vi.fn().mockResolvedValue('awaiting_confirmation'),
    };
    const update = vi.fn();
    await deliverOutboxRecord({
      id: 'expired', channel: 'whatsappGroup', attempts: 1,
      payload: { target: 'cleaning', text: 'Room cleaning required' },
      whatsappMessageId: 'receipt', receiptExpiresAt: new Date(Date.now() - 1),
    }, channel, update);
    expect(update).toHaveBeenCalledWith('expired', { status: 'FAILED', lastError: 'WhatsApp delivery could not be verified.' });
    expect(channel.send).not.toHaveBeenCalled();
  });

  it('does not automatically retry a send whose result was lost', async () => {
    const channel: NotificationChannel = { send: vi.fn().mockRejectedValue(new UnconfirmedWhatsAppDelivery()), checkDelivery: vi.fn() };
    const update = vi.fn();
    await deliverOutboxRecord({
      id: 'job', channel: 'whatsappGroup', payload: { target: 'cleaning', text: 'Room cleaning required' }, attempts: 0,
    }, channel, update);
    expect(update).toHaveBeenCalledWith('job', { status: 'FAILED', attempts: 1, lastError: 'WhatsApp delivery could not be verified.' });
  });

  it('keeps a deferred send queued without consuming a delivery attempt', async () => {
    const channel: NotificationChannel = {
      send: vi.fn().mockRejectedValue(new DeferredWhatsAppDelivery()),
      checkDelivery: vi.fn(),
    };
    const update = vi.fn();
    await expect(deliverOutboxRecord({
      id: 'busy', channel: 'whatsappGroup', attempts: 2,
      payload: { target: 'cleaning', text: 'Room cleaning required' },
    }, channel, update)).resolves.toBe('deferred');
    expect(update).toHaveBeenCalledWith('busy', {
      status: 'PENDING', lastError: null, nextAttemptAt: expect.any(Date),
    });
  });

  it('never dispatches a deferred request until the sender verifies group membership', async () => {
    vi.useFakeTimers();
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = 'https://sender.example';
    env.WHATSAPP_SENDER_SECRET = 'test-secret';
    const check = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('disconnected'))
      .mockResolvedValueOnce(Response.json({ inGroup: false }))
      .mockResolvedValueOnce(Response.json({ inGroup: true }));
    const channel: NotificationChannel = {
      send: vi.fn().mockResolvedValue({ messageId: 'outbound-1', status: 'awaiting_confirmation' }),
      checkDelivery: vi.fn(),
    };
    const record = {
      id: 'deferred', channel: 'whatsappGroup', phone: '09876543210', attempts: 0,
      payload: { target: 'cleaning', text: 'Room cleaning required', verifyMembership: true },
    };
    const update = vi.fn();
    try {
      await deliverOutboxRecord(record, channel, update);
      expect(update).toHaveBeenLastCalledWith('deferred', expect.objectContaining({ status: 'PENDING' }));
      vi.advanceTimersByTime(15_000);
      await deliverOutboxRecord(record, channel, update);
      expect(update).toHaveBeenLastCalledWith('deferred', expect.objectContaining({ status: 'FAILED' }));
      expect(channel.send).not.toHaveBeenCalled();
      await deliverOutboxRecord(record, channel, update);
      expect(channel.send).toHaveBeenCalledExactlyOnceWith({ target: 'cleaning', text: 'Room cleaning required', imageUrl: undefined });
    } finally {
      vi.useRealTimers();
      check.mockRestore();
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }
  });

  it('skips starting the outbox worker when WhatsApp sender env vars are unset', () => {
    const previousUrl = env.WHATSAPP_SENDER_URL;
    const previousSecret = env.WHATSAPP_SENDER_SECRET;
    env.WHATSAPP_SENDER_URL = undefined;
    env.WHATSAPP_SENDER_SECRET = undefined;
    const info = vi.fn();
    const addHook = vi.fn();

    try {
      registerHostelOutboxWorker({
        log: { info, error: vi.fn() },
        addHook,
      } as never);
    } finally {
      env.WHATSAPP_SENDER_URL = previousUrl;
      env.WHATSAPP_SENDER_SECRET = previousSecret;
    }

    expect(info).toHaveBeenCalledWith(
      'Hostel outbox worker skipped: WHATSAPP_SENDER_URL/SECRET not configured.'
    );
    expect(addHook).not.toHaveBeenCalled();
  });
});
