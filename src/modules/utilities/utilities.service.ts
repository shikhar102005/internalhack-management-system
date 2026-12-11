import type { Notification, Prisma, UserProfile } from '../../generated/prisma/client.js';
import type { LostFoundKind } from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { computeLostFoundMatchScore } from './matcher.js';
import { publishUtilityAlerts, saveContactAlert, saveUtilityAlert } from './utility-alerts.js';
import { notificationBus } from '../notifications/notification.service.js';
import { lostFoundPostedEvent } from '../../../shared/notification-events.js';

const MATCH_SCORE_THRESHOLD = 0.45;
const transactionOptions = { isolationLevel: 'ReadCommitted', timeout: 15_000 } as const;

function lockLostFound(tx: Prisma.TransactionClient) {
  // New reports can match across categories. One transaction lock keeps reports and resolutions consistent.
  return tx.$queryRaw`SELECT pg_advisory_xact_lock(36251, 3)::text`;
}

export async function createLostFoundReport(params: {
  reporterId: string;
  kind: LostFoundKind;
  title: string;
  description: string;
  category: string;
  buildingId?: string;
  locationNote?: string;
  reporterPhone: string;
  imageUrl?: string;
  occurredAt?: Date;
}) {
  const { item, matches, alerts } = await getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const item = await tx.lostFoundItem.create({
      data: {
        ...params, category: params.category.toUpperCase(),
        occurredAt: params.occurredAt ?? new Date(),
      },
      include: { building: { select: { id: true, code: true, name: true } } },
    });

    const candidates = await tx.lostFoundItem.findMany({
      where: {
        kind: item.kind === 'LOST' ? 'FOUND' : 'LOST',
        status: { in: ['OPEN', 'MATCHED'] },
        reporterId: { not: item.reporterId },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const matches = [];
    const alerts: Notification[] = [];
    for (const candidate of candidates) {
      const score = computeLostFoundMatchScore(item, candidate);
      if (score < MATCH_SCORE_THRESHOLD) continue;

      const lostItemId = item.kind === 'LOST' ? item.id : candidate.id;
      const foundItemId = item.kind === 'FOUND' ? item.id : candidate.id;
      const match = await tx.lostFoundMatch.upsert({
        where: { lostItemId_foundItemId: { lostItemId, foundItemId } },
        update: { score },
        create: { lostItemId, foundItemId, score, status: 'PENDING' },
      });
      matches.push(match);

      for (const [report, possibleMatch] of [[item, candidate], [candidate, item]] as const) {
        alerts.push(await saveUtilityAlert(tx, {
          userId: report.reporterId,
          eventType: 'LOST_FOUND_MATCH',
          title: `Possible match for ${report.title}`,
          body: `Your ${report.kind.toLowerCase()} report matched "${possibleMatch.title}". Review it in Lost & Found.`,
          reason: 'Matches your active Lost & Found report',
          payload: { matchId: match.id, lostItemId, foundItemId, score },
        }));
      }

      if (candidate.status !== 'MATCHED') {
        await tx.lostFoundItem.update({ where: { id: candidate.id }, data: { status: 'MATCHED' } });
      }
    }

    if (matches.length) {
      await tx.lostFoundItem.update({ where: { id: item.id }, data: { status: 'MATCHED' } });
      return { item: { ...item, status: 'MATCHED' as const }, matches, alerts };
    }
    return { item, matches, alerts };
  }, transactionOptions);

  publishUtilityAlerts(alerts);
  notificationBus.emit(lostFoundPostedEvent);
  return { item, matches };
}

async function reopenUnmatchedReports(tx: Prisma.TransactionClient, itemIds: string[]) {
  await tx.lostFoundItem.updateMany({
    where: {
      id: { in: itemIds },
      status: 'MATCHED',
      lostMatches: { none: { status: 'PENDING' } },
      foundMatches: { none: { status: 'PENDING' } },
    },
    data: { status: 'OPEN' },
  });
}

async function resolveReports(tx: Prisma.TransactionClient, itemIds: string[]) {
  const otherMatches = await tx.lostFoundMatch.findMany({
    where: {
      status: 'PENDING',
      OR: [{ lostItemId: { in: itemIds } }, { foundItemId: { in: itemIds } }],
    },
    select: { id: true, lostItemId: true, foundItemId: true },
  });
  await tx.lostFoundItem.updateMany({
    where: { id: { in: itemIds } },
    data: { status: 'RESOLVED' },
  });
  if (otherMatches.length) {
    await tx.lostFoundMatch.updateMany({
      where: { id: { in: otherMatches.map((match) => match.id) } },
      data: { status: 'DISMISSED' },
    });
    await reopenUnmatchedReports(tx, [...new Set(otherMatches.flatMap((match) => [match.lostItemId, match.foundItemId]))]);
  }
}

async function getReporterMatch(tx: Prisma.TransactionClient, matchId: string, userId: string) {
  const match = await tx.lostFoundMatch.findUnique({
    where: { id: matchId },
    include: {
      lostItem: { omit: { reporterPhone: true } },
      foundItem: { omit: { reporterPhone: true } },
    },
  });
  if (!match) throw Errors.notFound('Lost & Found match');
  if (match.lostItem.reporterId !== userId && match.foundItem.reporterId !== userId) {
    throw Errors.forbidden('Only involved reporters can access this match.');
  }
  return match;
}

export async function updateLostFoundMatchStatus(params: {
  matchId: string;
  userId: string;
  status: 'CONFIRMED' | 'DISMISSED';
}) {
  return getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const match = await getReporterMatch(tx, params.matchId, params.userId);
    if (match.status === params.status) return match;
    if (match.status !== 'PENDING') throw Errors.conflict('This match has already been reviewed.');

    const updated = await tx.lostFoundMatch.update({
      where: { id: match.id },
      data: { status: params.status },
    });
    const items = [match.lostItemId, match.foundItemId];
    if (params.status === 'CONFIRMED') await resolveReports(tx, items);
    else await reopenUnmatchedReports(tx, items);
    return updated;
  }, transactionOptions);
}

export async function resolveLostFoundReport(itemId: string, userId: string) {
  return getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const report = await tx.lostFoundItem.findUnique({ where: { id: itemId } });
    if (!report) throw Errors.notFound('Lost & Found report');
    if (report.reporterId !== userId) throw Errors.forbidden('Only the reporter can resolve this item.');
    if (report.status !== 'RESOLVED') await resolveReports(tx, [itemId]);
    return { ...report, status: 'RESOLVED' as const };
  }, transactionOptions);
}

export async function removeLostFoundReport(itemId: string, userId: string) {
  return getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const report = await tx.lostFoundItem.findUnique({ where: { id: itemId } });
    if (!report) throw Errors.notFound('Lost & Found report');
    if (report.reporterId !== userId) throw Errors.forbidden('Only the reporter can remove this item.');
    if (report.status !== 'RESOLVED') throw Errors.conflict('Mark the report resolved before removing it.');
    return tx.lostFoundItem.delete({ where: { id: itemId } });
  }, transactionOptions);
}

export async function contactMatchedReporter(matchId: string, sender: UserProfile, message: string, requestId?: string) {
  const alert = await getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const match = await getReporterMatch(tx, matchId, sender.id);
    if (match.status === 'DISMISSED') throw Errors.conflict('This match was dismissed.');
    const other = match.lostItem.reporterId === sender.id ? match.foundItem : match.lostItem;
    if (requestId) {
      const previous = await tx.notification.findFirst({
        where: {
          userId: other.reporterId, module: 'UTILITIES', eventType: 'LOST_FOUND_CONTACT',
          AND: [
            { payload: { path: ['matchId'], equals: match.id } },
            { payload: { path: ['senderId'], equals: sender.id } },
            { payload: { path: ['requestId'], equals: requestId } },
          ],
        },
        select: { id: true },
      });
      if (previous) return null;
    }
    return saveUtilityAlert(tx, {
      userId: other.reporterId,
      eventType: 'LOST_FOUND_CONTACT',
      title: `Message about ${other.title}`,
      reason: 'A reporter contacted you about a Lost & Found match',
      body: `${sender.fullName}: ${message}\nReply to: ${sender.vitEmail}`,
      payload: {
        matchId: match.id, senderId: sender.id, senderName: sender.fullName, senderEmail: sender.vitEmail, message,
        ...(requestId ? { requestId } : {}),
      },
    });
  }, transactionOptions);
  if (alert) publishUtilityAlerts([alert]);
  return { sent: true, alreadySent: !alert };
}

export async function contactLostFoundReporter(
  itemId: string, sender: UserProfile, message: string, options: { claimantId?: string; requestId?: string } = {},
) {
  const alert = await getPrisma().$transaction(async (tx) => {
    await lockLostFound(tx);
    const item = await tx.lostFoundItem.findUnique({ where: { id: itemId } });
    if (!item) throw Errors.notFound('Lost & Found report');
    if (item.status === 'RESOLVED') {
      throw Errors.conflict('This Lost & Found report has already been resolved.');
    }
    const { claimantId, requestId } = options;
    let recipientId = item.reporterId;
    if (claimantId) {
      if (sender.id !== item.reporterId || claimantId === sender.id) {
        throw Errors.forbidden('Only the reporter can reply to a claimant.');
      }
      const claim = await tx.notification.findFirst({
        where: {
          userId: item.reporterId, module: 'UTILITIES', eventType: 'LOST_FOUND_CONTACT',
          AND: [
            { payload: { path: ['itemId'], equals: item.id } },
            { payload: { path: ['senderId'], equals: claimantId } },
          ],
        }, select: { id: true },
      });
      if (!claim) throw Errors.notFound('Claim conversation');
      recipientId = claimantId;
    } else if (item.reporterId === sender.id) {
      throw Errors.conflict('You cannot contact yourself on your own report.');
    }
    if (requestId || claimantId) {
      if (requestId) {
        const previous = await tx.notification.findFirst({
          where: {
            userId: recipientId, module: 'UTILITIES', eventType: 'LOST_FOUND_CONTACT',
            AND: [
              { payload: { path: ['itemId'], equals: item.id } },
              { payload: { path: ['senderId'], equals: sender.id } },
              { payload: { path: ['requestId'], equals: requestId } },
            ],
          }, select: { id: true },
        });
        if (previous) return null;
      }
      return saveUtilityAlert(tx, {
        userId: recipientId, eventType: 'LOST_FOUND_CONTACT',
        title: `Message about ${item.title}`, reason: 'A reply in a Lost & Found conversation',
        body: `${sender.fullName}: ${message}\nReply to: ${sender.vitEmail}`,
        payload: { itemId: item.id, senderId: sender.id, senderName: sender.fullName, senderEmail: sender.vitEmail, message,
          ...(requestId ? { requestId } : {}) },
      });
    }
    return saveContactAlert(tx, sender, message, { key: 'itemId', id: item.id }, {
      userId: item.reporterId,
      eventType: 'LOST_FOUND_CONTACT',
      title: `Message about ${item.title}`,
      reason: 'Someone contacted you about your Lost & Found report',
    });
  }, transactionOptions);
  if (alert) publishUtilityAlerts([alert]);
  return { sent: true, alreadySent: !alert };
}
