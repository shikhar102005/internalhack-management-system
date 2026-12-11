import type { Notification } from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';

interface MatchReport {
  id: string;
  reporterId: string;
}

interface MatchParticipants {
  id: string;
  lostItem: MatchReport;
  foundItem: MatchReport;
}

function payloadOf(value: Notification['payload']) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function messageDetails(row: Pick<Notification, 'id' | 'createdAt' | 'body' | 'payload'>) {
  const payload = payloadOf(row.payload);
  const { senderId } = payload;
  if (typeof senderId !== 'string') return null;

  // Older match messages and direct claims only stored their contact details in the alert body.
  const replyTo = '\nReply to: ';
  const emailAt = row.body.lastIndexOf(replyTo);
  const nameEnd = row.body.indexOf(': ');
  const legacyBody = nameEnd > 0 && emailAt > nameEnd + 2;
  const senderName = typeof payload.senderName === 'string' ? payload.senderName : legacyBody ? row.body.slice(0, nameEnd) : '';
  const senderEmail = typeof payload.senderEmail === 'string' ? payload.senderEmail : legacyBody ? row.body.slice(emailAt + replyTo.length) : '';
  const message = typeof payload.message === 'string' ? payload.message : legacyBody ? row.body.slice(nameEnd + 2, emailAt) : '';
  if (!senderName || !senderEmail.includes('@') || !message) return null;
  return { id: row.id, senderId, senderName, senderEmail, message, createdAt: row.createdAt };
}

export async function getMatchMessages(matches: MatchParticipants[]) {
  if (!matches.length) return new Map<string, NonNullable<ReturnType<typeof messageDetails>>[]>();
  const reportIds = new Set(matches.flatMap(({ lostItem, foundItem }) => [lostItem.id, foundItem.id]));
  const recipientIds = new Set(matches.flatMap(({ lostItem, foundItem }) => [lostItem.reporterId, foundItem.reporterId]));
  const alerts = await getPrisma().notification.findMany({
    where: {
      module: 'UTILITIES',
      eventType: 'LOST_FOUND_CONTACT',
      userId: { in: [...recipientIds] },
      OR: [
        ...matches.map(({ id }) => ({ payload: { path: ['matchId'], equals: id } })),
        ...[...reportIds].map((id) => ({ payload: { path: ['itemId'], equals: id } })),
      ],
    },
    select: { id: true, userId: true, createdAt: true, body: true, payload: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  return new Map(matches.map(({ id, lostItem, foundItem }) => {
    const messages = alerts.flatMap((alert) => {
      const payload = payloadOf(alert.payload);
      const recipient = alert.userId === lostItem.reporterId ? lostItem
        : alert.userId === foundItem.reporterId ? foundItem : null;
      const sender = recipient === lostItem ? foundItem : lostItem;
      if (!recipient || payload.senderId !== sender.reporterId ||
        (payload.matchId !== id && !(payload.matchId === undefined && payload.itemId === recipient.id))) return [];
      const details = messageDetails(alert);
      return details ? [details] : [];
    });
    return [id, messages] as const;
  }));
}
