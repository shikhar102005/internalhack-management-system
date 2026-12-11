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
        (payload.matchId !== id && !(payload.matchId === undefined && (payload.itemId === recipient.id || payload.itemId === sender.id)))) return [];
      const details = messageDetails(alert);
      return details ? [details] : [];
    });
    return [id, messages] as const;
  }));
}

export async function getReportConversations(report: MatchReport, viewerId: string) {
  const ownerId = report.reporterId;
  const alerts = await getPrisma().notification.findMany({
    where: {
      module: 'UTILITIES', eventType: 'LOST_FOUND_CONTACT',
      AND: [
        { payload: { path: ['itemId'], equals: report.id } },
        viewerId === ownerId
          ? { OR: [{ userId: ownerId }, { payload: { path: ['senderId'], equals: ownerId } }] }
          : { OR: [
            { userId: ownerId, payload: { path: ['senderId'], equals: viewerId } },
            { userId: viewerId, payload: { path: ['senderId'], equals: ownerId } },
          ] },
      ],
    },
    select: { id: true, userId: true, createdAt: true, body: true, payload: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const threads = new Map<string, { claimantId: string; name: string; messages: NonNullable<ReturnType<typeof messageDetails>>[] }>();
  for (const alert of alerts) {
    const message = messageDetails(alert);
    if (!message || alert.userId !== ownerId || message.senderId === ownerId ||
      (viewerId !== ownerId && viewerId !== message.senderId) || threads.has(message.senderId)) continue;
    threads.set(message.senderId, { claimantId: message.senderId, name: message.senderName, messages: [] });
  }
  for (const alert of alerts) {
    const message = messageDetails(alert);
    if (!message) continue;
    const incoming = alert.userId === ownerId && message.senderId !== ownerId;
    const claimantId = incoming ? message.senderId : alert.userId;
    if (viewerId !== ownerId && claimantId !== viewerId) continue;
    if (incoming || message.senderId === ownerId) threads.get(claimantId)?.messages.push(message);
  }
  return [...threads.values()];
}
