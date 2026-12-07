import type {
  CrowdLevel,
  DataSource,
  MealType,
  MessCreditListingStatus,
  UserRole,
} from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { dispatchNotification } from '../notifications/notification.service.js';

/**
 * Computes rolling weighted queue estimation from recent snapshots (last 90 minutes).
 * Staff reports receive 2x weight compared to student crowd-sourced reports.
 */
export async function estimateMessQueue(messId: string) {
  const prisma = getPrisma();
  const cutoff = new Date(Date.now() - 90 * 60 * 1000);

  const snapshots = await prisma.messQueueSnapshot.findMany({
    where: { messId, createdAt: { gte: cutoff } },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });

  if (snapshots.length === 0) {
    return {
      messId,
      estimatedWaitMinutes: 5,
      crowdLevel: 'LOW' as CrowdLevel,
      sampleCount: 0,
      lastUpdatedAt: null,
    };
  }

  let totalWeight = 0;
  let weightedMinutes = 0;
  const now = Date.now();

  for (const snap of snapshots) {
    const ageMinutes = Math.max(1, (now - snap.createdAt.getTime()) / 60000);
    const recencyWeight = 1 / (1 + ageMinutes / 20);
    const roleWeight = snap.source === 'STAFF' ? 2.0 : 1.0;
    const weight = recencyWeight * roleWeight;
    totalWeight += weight;
    weightedMinutes += snap.estimatedWaitMinutes * weight;
  }

  const avgWait = Math.round(weightedMinutes / totalWeight);
  const crowdLevel: CrowdLevel = avgWait >= 15 ? 'HIGH' : avgWait >= 8 ? 'MEDIUM' : 'LOW';

  return {
    messId,
    estimatedWaitMinutes: avgWait,
    crowdLevel,
    sampleCount: snapshots.length,
    lastUpdatedAt: snapshots[0]!.createdAt,
  };
}

/**
 * Publishes a Mess Credit listing and notifies students watching for matching mess credits.
 */
export async function createMessCreditListing(params: {
  sellerId: string;
  messId: string;
  mealType: MealType;
  validDate: Date;
  creditsCount: number;
  askingPriceInr: number;
  notes?: string;
  contactHint?: string;
}) {
  const prisma = getPrisma();
  const mess = await prisma.mess.findUnique({ where: { id: params.messId } });
  if (!mess) throw Errors.notFound('Mess');

  const listing = await prisma.messCreditListing.create({
    data: {
      sellerId: params.sellerId,
      messId: params.messId,
      mealType: params.mealType,
      validDate: params.validDate,
      creditsCount: params.creditsCount,
      askingPriceInr: params.askingPriceInr,
      notes: params.notes,
      contactHint: params.contactHint,
      status: 'OPEN',
    },
    include: { mess: true, seller: { select: { id: true, fullName: true, regNo: true } } },
  });

  // Notify matching watchers (Tier 1 active requirement!)
  const watches = await prisma.messCreditWatch.findMany({
    where: {
      isActive: true,
      userId: { not: params.sellerId },
      OR: [{ messId: params.messId }, { messId: null }],
    },
  });

  const matchingUsers = new Set<string>();
  for (const w of watches) {
    if (w.maxPriceInr === null || w.maxPriceInr >= params.askingPriceInr) {
      matchingUsers.add(w.userId);
    }
  }

  await Promise.all(
    Array.from(matchingUsers).map((watcherUserId) =>
      dispatchNotification({
        userId: watcherUserId,
        module: 'DINING',
        eventType: 'MESS_CREDIT_LISTING',
        title: `Mess Credit Available: ${mess.name} (₹${params.askingPriceInr})`,
        body: `${listing.seller.fullName} listed ${params.creditsCount} ${params.mealType} credit(s). Open inquiry chat to coordinate.`,
        contextIds: { messId: params.messId, askingPriceInr: params.askingPriceInr },
        payload: { listingId: listing.id, messId: mess.id, askingPriceInr: params.askingPriceInr },
      })
    )
  );

  return listing;
}

/**
 * Adds a message in the buyer-seller inquiry thread and notifies counterparty as Tier 1.
 */
export async function addMessCreditInquiry(params: {
  listingId: string;
  senderId: string;
  senderName: string;
  message: string;
}) {
  const prisma = getPrisma();
  const listing = await prisma.messCreditListing.findUnique({
    where: { id: params.listingId },
    include: {
      mess: true,
      inquiries: { select: { senderId: true } },
    },
  });
  if (!listing) throw Errors.notFound('Mess credit listing');
  if (listing.status === 'COMPLETED' || listing.status === 'CANCELLED') {
    throw Errors.conflict(`Cannot inquire on a ${listing.status} listing.`);
  }

  const inquiry = await prisma.messCreditInquiry.create({
    data: {
      listingId: listing.id,
      senderId: params.senderId,
      message: params.message,
    },
    include: {
      sender: { select: { id: true, fullName: true, regNo: true } },
    },
  });

  const recipients = new Set<string>();
  if (params.senderId !== listing.sellerId) {
    recipients.add(listing.sellerId);
  } else {
    for (const prev of listing.inquiries) {
      if (prev.senderId !== listing.sellerId) recipients.add(prev.senderId);
    }
  }

  await Promise.all(
    Array.from(recipients).map((recipientId) =>
      dispatchNotification({
        userId: recipientId,
        module: 'DINING',
        eventType: 'MESS_CREDIT_INQUIRY',
        title: `New message on ${listing.mess.name} credit listing`,
        body: `${params.senderName}: "${params.message.slice(0, 100)}"`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Direct coordination message on an active Mess Credit listing',
        },
        payload: { listingId: listing.id, inquiryId: inquiry.id },
      })
    )
  );

  return inquiry;
}

/**
 * Updates listing status (`OPEN` -> `RESERVED` -> `COMPLETED` / `CANCELLED`) by seller only.
 */
export async function updateMessCreditStatus(params: {
  listingId: string;
  userId: string;
  status: MessCreditListingStatus;
}) {
  const prisma = getPrisma();
  const listing = await prisma.messCreditListing.findUnique({
    where: { id: params.listingId },
    include: { mess: true, inquiries: { select: { senderId: true } } },
  });
  if (!listing) throw Errors.notFound('Mess credit listing');
  if (listing.sellerId !== params.userId) {
    throw Errors.forbidden('Only the listing seller can update its status.');
  }

  const updated = await prisma.messCreditListing.update({
    where: { id: listing.id },
    data: { status: params.status },
  });

  const buyerIds = new Set(
    listing.inquiries.map((i) => i.senderId).filter((id) => id !== listing.sellerId)
  );

  await Promise.all(
    Array.from(buyerIds).map((buyerId) =>
      dispatchNotification({
        userId: buyerId,
        module: 'DINING',
        eventType: 'MESS_CREDIT_STATUS',
        title: `Mess credit listing marked ${params.status}`,
        body: `The ${listing.mess.name} credit listing you messaged about is now ${params.status}.`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Status update on a Mess Credit listing you inquired about',
        },
        payload: { listingId: listing.id, status: params.status },
      })
    )
  );

  return updated;
}

export function resolveQueueSource(role: UserRole): DataSource {
  return role === 'STAFF' || role === 'ADMIN' ? 'STAFF' : 'STUDENT';
}
