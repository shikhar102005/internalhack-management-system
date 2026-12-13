import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import {
  createNotificationChannel,
  DeferredWhatsAppDelivery,
  getHostelMembership,
  DELIVERY_UNCONFIRMED,
  getWhatsAppGroupStatus,
  NOTIFICATION_CHANNEL_NAME,
  resumeHostelMembershipChecks,
  UnconfirmedWhatsAppDelivery,
  type NotificationChannel,
} from './notification-channel.js';

const MAX_ATTEMPTS = 3;
const IDLE_DELAY_MS = 30_000;
const MEMBERSHIP_RECHECK_DELAY_MS = 15_000;
const RECEIPT_WINDOW_MS = 10 * 60_000;
const FIRST_RECEIPT_CHECK_MS = 5_000;
const EARLY_RECEIPT_RETRY_MS = 12_000;
const senderAvailability = new WeakMap<FastifyInstance, boolean>();

export function hostelSenderAvailability(app: FastifyInstance): boolean | undefined {
  return senderAvailability.get(app);
}

interface OutboxRecord {
  id: string;
  channel: string;
  payload: unknown;
  attempts: number;
  photoPath?: string | null;
  whatsappMessageId?: string | null;
  dispatchStartedAt?: Date | null;
  receiptExpiresAt?: Date | null;
  phone?: string | null;
}

const messageSchema = z.object({
  target: z.enum(['cleaning', 'maintenance']),
  text: z.string().min(1),
  imageUrl: z.string().url().optional(),
  verifyMembership: z.literal(true).optional(),
}).strict();

function retryableErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : 'Notification delivery failed.';
}

export async function deliverOutboxRecord(
  record: OutboxRecord,
  channel: NotificationChannel,
  updateOutbox: (
    id: string,
    data: {
      attempts?: number;
      lastError: string | null;
      status: 'PENDING' | 'SENT' | 'FAILED';
      sentAt?: Date;
      nextAttemptAt?: Date;
      whatsappMessageId?: string;
      receiptExpiresAt?: Date;
    }
  ) => Promise<void>,
  signPhoto = createPhotoUrl
): Promise<'deferred' | void> {
  const parsed = messageSchema.safeParse(record.payload);
  const attempts = record.attempts + 1;
  if (record.whatsappMessageId && parsed.success) {
    const status = await channel.checkDelivery(parsed.data.target, record.whatsappMessageId)
      .catch(() => 'awaiting_confirmation' as const);
    if (status === 'confirmed') {
      await updateOutbox(record.id, { status: 'SENT', lastError: null, sentAt: new Date() });
    } else if (status === 'failed') {
      await updateOutbox(record.id, { status: 'FAILED', lastError: 'WhatsApp reported a delivery failure.' });
    } else if (record.receiptExpiresAt && record.receiptExpiresAt.getTime() <= Date.now()) {
      await updateOutbox(record.id, { status: 'FAILED', lastError: DELIVERY_UNCONFIRMED });
    } else {
      const now = Date.now();
      const expiresAt = record.receiptExpiresAt ?? new Date(now + RECEIPT_WINDOW_MS);
      const early = expiresAt.getTime() - now > RECEIPT_WINDOW_MS - 60_000;
      await updateOutbox(record.id, {
        status: 'PENDING', lastError: null,
        nextAttemptAt: new Date(Math.min(expiresAt.getTime(), now + (early ? EARLY_RECEIPT_RETRY_MS : 60_000))),
        receiptExpiresAt: expiresAt,
      });
    }
    return;
  }

  if (parsed.success && record.channel === NOTIFICATION_CHANNEL_NAME && parsed.data.verifyMembership) {
    const phone = record.phone;
    const membership = phone ? await getHostelMembership({ target: parsed.data.target, phone, refresh: true }) : 'not_member';
    if (membership === 'unavailable') {
      await updateOutbox(record.id, { status: 'PENDING', lastError: null, nextAttemptAt: new Date(Date.now() + MEMBERSHIP_RECHECK_DELAY_MS) });
      return 'deferred';
    }
    if (membership === 'not_member') {
      await updateOutbox(record.id, { status: 'FAILED', lastError: 'The saved phone number is not in the hostel WhatsApp group.' });
      return;
    }
  }

  let receipt: Awaited<ReturnType<NotificationChannel['send']>>;
  try {
    if (!parsed.success || record.channel !== NOTIFICATION_CHANNEL_NAME) {
      throw new Error('Outbox notification payload or channel is invalid.');
    }
    const { target, text } = parsed.data;
    const imageUrl = record.photoPath ? await signPhoto(record.photoPath) : parsed.data.imageUrl;
    receipt = await channel.send({ target, text, imageUrl });
  } catch (error) {
    if (error instanceof DeferredWhatsAppDelivery) {
      await updateOutbox(record.id, {
        status: 'PENDING', lastError: null, nextAttemptAt: new Date(Date.now() + MEMBERSHIP_RECHECK_DELAY_MS),
      });
      return 'deferred';
    }
    const retry = !(error instanceof UnconfirmedWhatsAppDelivery) && attempts < MAX_ATTEMPTS;
    await updateOutbox(record.id, {
      attempts,
      lastError: retryableErrorMessage(error),
      status: retry ? 'PENDING' : 'FAILED',
      ...(retry ? { nextAttemptAt: new Date(Date.now() + 1_000 * 2 ** (attempts - 1)) } : {}),
    });
    return;
  }

  const delivery = receipt.status === 'confirmed'
    ? { status: 'SENT' as const, sentAt: new Date() }
    : { status: 'PENDING' as const, nextAttemptAt: new Date(Date.now() + FIRST_RECEIPT_CHECK_MS), receiptExpiresAt: new Date(Date.now() + RECEIPT_WINDOW_MS) };
  await updateOutbox(record.id, { ...delivery, attempts, lastError: null, whatsappMessageId: receipt.messageId });
}

async function createPhotoUrl(path: string): Promise<string> {
  const { data, error } = await getSupabaseAdmin().storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUrl(path, 120);
  if (error || !data?.signedUrl) throw new Error('Could not create the maintenance photo URL.');
  return data.signedUrl;
}

export async function processPendingOutbox(
  prisma: PrismaClient = getPrisma(),
  channel: NotificationChannel = createNotificationChannel()
): Promise<'idle' | 'processed' | 'deferred'> {
  const claim = await prisma.$transaction(async (transaction) => {
    const [record] = await transaction.$queryRaw<OutboxRecord[]>`
      SELECT outbox.id, outbox.channel, outbox.payload, outbox.attempts, request.photo_path AS "photoPath",
        outbox.whatsapp_message_id AS "whatsappMessageId", outbox.dispatch_started_at AS "dispatchStartedAt", outbox.receipt_expires_at AS "receiptExpiresAt", student.phone
      FROM notification_outbox AS outbox
      LEFT JOIN hostel_requests AS request ON request.id = outbox.hostel_request_id
      LEFT JOIN user_profiles AS student ON student.id = request.user_id
      WHERE outbox.status = 'PENDING'::"OutboxStatus" AND outbox.next_attempt_at <= CURRENT_TIMESTAMP
        AND (outbox.dispatch_started_at IS NULL OR outbox.dispatch_started_at <= CURRENT_TIMESTAMP - INTERVAL '2 minutes')
      ORDER BY outbox.next_attempt_at ASC, outbox.created_at ASC
      LIMIT 1
      FOR UPDATE OF outbox SKIP LOCKED
    `;

    if (!record) return null;
    const interrupted = record.dispatchStartedAt && !record.whatsappMessageId;
    await transaction.notificationOutbox.update({
      where: { id: record.id },
      data: interrupted
        ? { status: 'FAILED', lastError: DELIVERY_UNCONFIRMED, dispatchStartedAt: null }
        : { dispatchStartedAt: new Date() },
    });
    return { record, interrupted: Boolean(interrupted) };
  });
  if (!claim) return 'idle';
  if (claim.interrupted) return 'processed';
  const { record } = claim;
  const result = await deliverOutboxRecord(record, channel, async (id, data) => {
    await prisma.notificationOutbox.update({ where: { id }, data: { ...data, dispatchStartedAt: null } });
  });
  return result ?? 'processed';
}

export function registerHostelOutboxWorker(app: FastifyInstance): void {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    app.log.info('Hostel outbox worker skipped: WHATSAPP_SENDER_URL/SECRET not configured.');
    return;
  }

  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wakeWait: (() => void) | undefined;
  let wakeCount = 0;
  let workerPromise: Promise<void> | undefined;
  let nextSenderCheck = 0;
  let senderReady = false;
  let failureDelay = 5_000;
  const channel = createNotificationChannel();
  app.addHook('onReady', async () => {
    workerPromise = run();
  });
  app.addHook('onResponse', (request, reply, done) => {
    const route = request.routeOptions.url;
    if (reply.statusCode === 201 && (route === '/api/v1/hostel/cleaning' || route === '/api/v1/hostel/maintenance') &&
        (senderReady || Date.now() >= nextSenderCheck)) {
      wakeCount++;
      wakeWait?.();
    }
    done();
  });
  app.addHook('onClose', async () => {
    stopping = true;
    wakeWait?.();
    await workerPromise;
  });

  async function run() {
    while (!stopping) {
      const wakeCountAtStart = wakeCount;
      let delay = IDLE_DELAY_MS;
      try {
        const now = Date.now();
        if (!senderReady && now < nextSenderCheck) {
          delay = nextSenderCheck - now;
        } else {
          const next = await getPrisma().notificationOutbox.findFirst({
            where: {
              status: 'PENDING',
              OR: [{ dispatchStartedAt: null }, { dispatchStartedAt: { lte: new Date(now - 120_000) } }],
            },
            orderBy: { nextAttemptAt: 'asc' },
            select: { nextAttemptAt: true },
          });
          if (next && next.nextAttemptAt.getTime() > now) {
            delay = Math.min(delay, Math.max(1, next.nextAttemptAt.getTime() - Date.now()));
          } else if (next && !stopping) {
            if (now >= nextSenderCheck) {
              const ready = await getWhatsAppGroupStatus()
                .then(status => status.ready && status.deliveryReceipts === true &&
                  (status.cleaningConfigured || status.maintenanceConfigured))
                .catch(() => false);
              senderAvailability.set(app, ready);
              if (ready && !senderReady) resumeHostelMembershipChecks();
              senderReady = ready;
              failureDelay = senderReady ? 5_000 : Math.min(failureDelay * 2, 30_000);
              nextSenderCheck = Date.now() + (senderReady ? 30_000 : failureDelay);
            }
            if (senderReady && !stopping) {
              const result = await processPendingOutbox(getPrisma(), channel);
              if (result === 'processed') continue;
              if (result === 'deferred') {
                senderReady = false;
                failureDelay = MEMBERSHIP_RECHECK_DELAY_MS;
                nextSenderCheck = Date.now() + MEMBERSHIP_RECHECK_DELAY_MS;
              }
            }
            if (!senderReady) delay = failureDelay;
          }
        }
      } catch (error) {
        app.log.error({ code: (error as { code?: string }).code }, 'Hostel notification outbox check failed.');
      }
      if (stopping) return;
      if (wakeCount !== wakeCountAtStart) continue;
      await new Promise<void>((resolve) => {
        wakeWait = () => {
          clearTimeout(timer);
          wakeWait = undefined;
          resolve();
        };
        timer = setTimeout(wakeWait, delay);
        timer.unref();
      });
    }
  }
}
