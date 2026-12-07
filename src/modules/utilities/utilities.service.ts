import type { LostFoundKind, MatchStatus } from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { computeLostFoundMatchScore } from './matcher.js';

const MATCH_SCORE_THRESHOLD = 0.45;

/**
 * Creates a Lost or Found report, automatically compares it against open opposite-kind
 * reports, persists likely matches, and triggers Tier 1 alerts for BOTH users.
 */
export async function createLostFoundReport(params: {
  reporterId: string;
  kind: LostFoundKind;
  title: string;
  description: string;
  category: string;
  buildingId?: string;
  locationNote?: string;
  imageUrl?: string;
  occurredAt?: Date;
}) {
  const prisma = getPrisma();

  const item = await prisma.lostFoundItem.create({
    data: {
      reporterId: params.reporterId,
      kind: params.kind,
      title: params.title,
      description: params.description,
      category: params.category.toUpperCase(),
      buildingId: params.buildingId ?? null,
      locationNote: params.locationNote,
      imageUrl: params.imageUrl,
      occurredAt: params.occurredAt ?? new Date(),
      status: 'OPEN',
    },
    include: { building: { select: { id: true, code: true, name: true } } },
  });

  const oppositeKind: LostFoundKind = params.kind === 'LOST' ? 'FOUND' : 'LOST';
  const candidates = await prisma.lostFoundItem.findMany({
    where: {
      kind: oppositeKind,
      status: { in: ['OPEN', 'MATCHED'] },
      reporterId: { not: params.reporterId },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const createdMatches = [];

  for (const candidate of candidates) {
    const score = computeLostFoundMatchScore(item, candidate);
    if (score < MATCH_SCORE_THRESHOLD) continue;

    const lostItemId = item.kind === 'LOST' ? item.id : candidate.id;
    const foundItemId = item.kind === 'FOUND' ? item.id : candidate.id;

    const match = await prisma.lostFoundMatch.upsert({
      where: { lostItemId_foundItemId: { lostItemId, foundItemId } },
      update: { score },
      create: { lostItemId, foundItemId, score, status: 'PENDING' },
    });

    createdMatches.push(match);

    // Alert BOTH reporters with Tier 1 priority (active personal requirement!)
    await Promise.all([
      dispatchNotification({
        userId: item.reporterId,
        module: 'UTILITIES',
        eventType: 'LOST_FOUND_MATCH',
        title: `Possible Match Found (${Math.round(score * 100)}% confidence)`,
        body: `Your ${item.kind.toLowerCase()} report "${item.title}" matched "${candidate.title}".`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Matches your active Lost & Found item report',
        },
        payload: { matchId: match.id, lostItemId, foundItemId, score },
      }),
      dispatchNotification({
        userId: candidate.reporterId,
        module: 'UTILITIES',
        eventType: 'LOST_FOUND_MATCH',
        title: `Possible Match Found (${Math.round(score * 100)}% confidence)`,
        body: `Your ${candidate.kind.toLowerCase()} report "${candidate.title}" matched "${item.title}".`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Matches your active Lost & Found item report',
        },
        payload: { matchId: match.id, lostItemId, foundItemId, score },
      }),
    ]);
  }

  if (createdMatches.length > 0) {
    await prisma.lostFoundItem.update({
      where: { id: item.id },
      data: { status: 'MATCHED' },
    });
  }

  return { item, matches: createdMatches };
}

/**
 * Updates a Lost & Found match status (CONFIRMED or DISMISSED) by either involved reporter.
 */
export async function updateLostFoundMatchStatus(params: {
  matchId: string;
  userId: string;
  status: MatchStatus;
}) {
  const prisma = getPrisma();
  const match = await prisma.lostFoundMatch.findUnique({
    where: { id: params.matchId },
    include: { lostItem: true, foundItem: true },
  });
  if (!match) throw Errors.notFound('Lost & Found match');

  const isInvolved =
    match.lostItem.reporterId === params.userId || match.foundItem.reporterId === params.userId;
  if (!isInvolved) {
    throw Errors.forbidden('Only involved reporters can update this match.');
  }

  const updated = await prisma.lostFoundMatch.update({
    where: { id: match.id },
    data: { status: params.status },
  });

  if (params.status === 'CONFIRMED') {
    await prisma.lostFoundItem.updateMany({
      where: { id: { in: [match.lostItemId, match.foundItemId] } },
      data: { status: 'RESOLVED' },
    });
  }

  return updated;
}
