import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import {
  createNotificationChannel,
  getWhatsAppGroupStatus,
  NOTIFICATION_CHANNEL_NAME,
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
}

const messageSchema = z.object({
  target: z.enum(['cleaning', 'maintenance']),
  text: z.string().min(1),
  imageUrl: z.string().url().optional(),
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
      attempts: number;
      lastError: string | null;
      status: 'PENDING' | 'SENT' | 'FAILED';
      sentAt?: Date;
      nextAttemptAt?: Date;
    }
  ) => Promise<void>,
  signPhoto = createPhotoUrl
): Promise<void> {
  const parsed = messageSchema.safeParse(record.payload);
  const attempts = record.attempts + 1;

  try {
    if (!parsed.success || record.channel !== NOTIFICATION_CHANNEL_NAME) {
      throw new Error('Outbox notification payload or channel is invalid.');
    }
    const imageUrl = record.photoPath ? await signPhoto(record.photoPath) : parsed.data.imageUrl;
    await channel.send({ ...parsed.data, imageUrl });
  } catch (error) {
    const retry = attempts < MAX_ATTEMPTS;
    await updateOutbox(record.id, {
      attempts,
      lastError: retryableErrorMessage(error),
      status: retry ? 'PENDING' : 'FAILED',
      ...(retry ? { nextAttemptAt: new Date(Date.now() + 1_000 * 2 ** (attempts - 1)) } : {}),
    });
    return;
  }

  await updateOutbox(record.id, { attempts, lastError: null, status: 'SENT', sentAt: new Date() });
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
  return prisma.$transaction(async (transaction) => {
    const [record] = await transaction.$queryRaw<OutboxRecord[]>`
      SELECT outbox.id, outbox.channel, outbox.payload, outbox.attempts, request.photo_path AS "photoPath"
      FROM notification_outbox AS outbox
      LEFT JOIN hostel_requests AS request ON request.id = outbox.hostel_request_id
      WHERE outbox.status = 'PENDING'::"OutboxStatus" AND outbox.next_attempt_at <= CURRENT_TIMESTAMP
      ORDER BY outbox.next_attempt_at ASC, outbox.created_at ASC
      LIMIT 1
      FOR UPDATE OF outbox SKIP LOCKED
    `;

    if (!record) return 0;
    await deliverOutboxRecord(record, channel, async (id, data) => {
      await transaction.notificationOutbox.update({ where: { id }, data });
    });
    return 1;
  }, { timeout: 25_000 });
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
          senderReady = await getWhatsAppGroupStatus().then(status => status.ready === true).catch(() => false);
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
