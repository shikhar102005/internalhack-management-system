import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import {
  createNotificationChannel,
  checkWhatsAppGroupMember,
  DELIVERY_UNCONFIRMED,
  getWhatsAppGroupStatus,
  NOTIFICATION_CHANNEL_NAME,
  UnconfirmedWhatsAppDelivery,
  type NotificationChannel,
} from './notification-channel.js';

const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 1_000;

interface OutboxRecord {
  id: string;
  channel: string;
  payload: unknown;
  attempts: number;
  photoPath?: string | null;
  whatsappMessageId?: string | null;
  dispatchStartedAt?: Date | null;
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
    }
  ) => Promise<void>,
  signPhoto = createPhotoUrl
): Promise<void> {
  const parsed = messageSchema.safeParse(record.payload);
  const attempts = record.attempts + 1;
  if (record.whatsappMessageId && parsed.success) {
    const status = await channel.checkDelivery(parsed.data.target, record.whatsappMessageId)
      .catch(() => 'awaiting_confirmation' as const);
    if (status === 'confirmed') {
      await updateOutbox(record.id, { status: 'SENT', lastError: null, sentAt: new Date() });
    } else if (status === 'failed') {
      await updateOutbox(record.id, { status: 'FAILED', lastError: 'WhatsApp reported a delivery failure.' });
    } else {
      await updateOutbox(record.id, {
        status: 'PENDING', lastError: null, nextAttemptAt: new Date(Date.now() + 15_000),
      });
    }
    return;
  }

  if (parsed.success && record.channel === NOTIFICATION_CHANNEL_NAME && parsed.data.verifyMembership) {
    const phone = record.phone;
    const membership = phone ? await checkWhatsAppGroupMember({ target: parsed.data.target, phone }).catch(() => null) : { inGroup: false };
    if (!membership) {
      await updateOutbox(record.id, { status: 'PENDING', lastError: null, nextAttemptAt: new Date(Date.now() + 20_000) });
      return;
    }
    if (!membership.inGroup) {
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
    : { status: 'PENDING' as const, nextAttemptAt: new Date(Date.now() + 5_000) };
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
): Promise<number> {
  const record = await prisma.$transaction(async (transaction) => {
    const [record] = await transaction.$queryRaw<OutboxRecord[]>`
      SELECT outbox.id, outbox.channel, outbox.payload, outbox.attempts, request.photo_path AS "photoPath",
        outbox.whatsapp_message_id AS "whatsappMessageId", outbox.dispatch_started_at AS "dispatchStartedAt", student.phone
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
    return interrupted ? null : record;
  });
  if (!record) return 0;
  await deliverOutboxRecord(record, channel, async (id, data) => {
    await prisma.notificationOutbox.update({ where: { id }, data: { ...data, dispatchStartedAt: null } });
  });
  return 1;
}

export function registerHostelOutboxWorker(app: FastifyInstance): void {
  if (!env.WHATSAPP_SENDER_URL || !env.WHATSAPP_SENDER_SECRET) {
    app.log.info('Hostel outbox worker skipped: WHATSAPP_SENDER_URL/SECRET not configured.');
    return;
  }

  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wakeWait: (() => void) | undefined;
  let workerPromise: Promise<void> | undefined;
  let senderReady = false;
  let senderCheckedAt = 0;

  const run = async () => {
    while (!stopping) {
      try {
        if (Date.now() - senderCheckedAt >= 5_000) {
          senderCheckedAt = Date.now();
          senderReady = await getWhatsAppGroupStatus().then(status => status.ready && status.deliveryReceipts === true).catch(() => false);
        }
        if (senderReady && !stopping && await processPendingOutbox()) continue;
      } catch (error) {
        app.log.error({ code: (error as { code?: string }).code }, 'Hostel notification outbox poll failed.');
      }
      if (stopping) return;
      await new Promise<void>((resolve) => {
        wakeWait = resolve;
        timer = setTimeout(() => {
          timer = undefined;
          wakeWait = undefined;
          resolve();
        }, POLL_INTERVAL_MS);
      });
    }
  };

  app.addHook('onReady', async () => {
    workerPromise = run();
  });
  app.addHook('onClose', async () => {
    stopping = true;
    if (timer) clearTimeout(timer);
    wakeWait?.();
    await workerPromise;
  });
}
