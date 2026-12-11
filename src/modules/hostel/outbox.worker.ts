import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import {
  createNotificationChannel,
  NOTIFICATION_CHANNEL_NAME,
  type NotificationChannel,
} from './notification-channel.js';

const MAX_ATTEMPTS = 3;
const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 1_000;

interface OutboxRecord {
  id: string;
  channel: string;
  payload: unknown;
  attempts: number;
}

const messageSchema = z.object({
  target: z.enum(['cleaning', 'maintenance']),
  text: z.string().min(1),
  imageUrl: z.string().url().optional(),
}).strict();

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
    }
  ) => Promise<void>,
  delay: (ms: number) => Promise<void> = wait
): Promise<void> {
  const parsed = messageSchema.safeParse(record.payload);
  let attempts = record.attempts;

  while (attempts < MAX_ATTEMPTS) {
    try {
      if (!parsed.success || record.channel !== NOTIFICATION_CHANNEL_NAME) {
        throw new Error('Outbox notification payload or channel is invalid.');
      }
      await channel.send(parsed.data);
      attempts += 1;
      await updateOutbox(record.id, {
          attempts,
          lastError: null,
          status: 'SENT',
          sentAt: new Date(),
      });
      return;
    } catch (error) {
      attempts += 1;
      const isFinalAttempt = attempts >= MAX_ATTEMPTS;
      await updateOutbox(record.id, {
          attempts,
          lastError: retryableErrorMessage(error),
          status: isFinalAttempt ? 'FAILED' : 'PENDING',
      });
      if (!isFinalAttempt) await delay(1_000 * 2 ** (attempts - 1));
    }
  }
}

export async function processPendingOutbox(
  prisma: PrismaClient = getPrisma(),
  channel: NotificationChannel = createNotificationChannel(),
  delay: (ms: number) => Promise<void> = wait
): Promise<number> {
  return prisma.$transaction(async (transaction) => {
    const records = await transaction.$queryRaw<OutboxRecord[]>`
      SELECT id, channel, payload, attempts
      FROM notification_outbox
      WHERE status = 'PENDING'::"OutboxStatus"
      ORDER BY created_at ASC
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    `;

    for (const record of records) {
      await deliverOutboxRecord(
        record,
        channel,
        async (id, data) => {
          await transaction.notificationOutbox.update({ where: { id }, data });
        },
        delay
      );
    }
    return records.length;
  }, { timeout: 30_000 });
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

  const run = async () => {
    while (!stopping) {
      try {
        await processPendingOutbox();
      } catch {
        app.log.error('Hostel notification outbox poll failed.');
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
