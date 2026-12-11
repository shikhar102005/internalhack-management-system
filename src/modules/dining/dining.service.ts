import type {
  CrowdLevel,
  DataSource,
  MealType,
  MessCreditListingStatus,
  UserRole,
} from '../../generated/prisma/enums.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { dispatchNotification, publishNotification, saveNotification } from '../notifications/notification.service.js';

export const PAID_MESS_CODES = ['L-PAID', 'K-PAID', 'F-PAID', 'T-PAID'] as const;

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
  if (mess.type && mess.type !== 'PAID') {
    throw Errors.badRequest('MRP credits are only usable in Paid Messes.');
  }

  const sellerBalance = await prisma.messCreditBalance.findUnique({
    where: { userId_messId: { userId: params.sellerId, messId: params.messId } },
  });
  if (sellerBalance && sellerBalance.remainingCredits < params.creditsCount) {
    throw Errors.conflict(
      `Insufficient remaining credits for ${mess.name} (${sellerBalance.remainingCredits} left).`
    );
  }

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
        title: `MRP Credits Available: ${mess.name} (₹${params.askingPriceInr})`,
        body: `${listing.seller.fullName} is selling ${params.creditsCount} MRP credit(s) for ${mess.name} (${params.mealType}) at ₹${params.askingPriceInr}.`,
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
  const { listing, updated } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mess_credit_listings WHERE id = ${params.listingId}::uuid FOR UPDATE`;
    const listing = await tx.messCreditListing.findUnique({
      where: { id: params.listingId },
      include: {
        mess: true,
        inquiries: { select: { senderId: true } },
        transactions: { where: { status: 'PENDING' }, select: { id: true }, take: 1 },
      },
    });
    if (!listing) throw Errors.notFound('Mess credit listing');
    if (listing.sellerId !== params.userId) {
      throw Errors.forbidden('Only the listing seller can update its status.');
    }
    if (listing.transactions.length) {
      throw Errors.conflict('Complete or cancel the pending transaction to change this listing.');
    }
    const updated = await tx.messCreditListing.update({
      where: { id: listing.id },
      data: { status: params.status },
    });
    return { listing, updated };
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

/**
 * Returns the student's remaining mess credit balances across paid messes (L-paid, K-paid, F-paid, T-paid)
 * and any other messes where they hold a tracked balance.
 */
export async function getMessCreditBalances(userId: string) {
  const prisma = getPrisma();
  const [paidMesses, balances] = await Promise.all([
    prisma.mess.findMany({
      where: { type: 'PAID' },
      orderBy: { code: 'asc' },
    }),
    prisma.messCreditBalance.findMany({
      where: { userId },
      include: { mess: { select: { id: true, code: true, name: true, block: true, type: true } } },
    }),
  ]);

  const byMessId = new Map(balances.map((b) => [b.messId, b]));
  const result = paidMesses.map((mess) => {
    const existing = byMessId.get(mess.id);
    return {
      messId: mess.id,
      messCode: mess.code,
      messName: mess.name,
      block: mess.block,
      type: mess.type,
      remainingCredits: existing?.remainingCredits ?? 0,
      updatedAt: existing?.updatedAt ?? null,
    };
  });

  const paidIds = new Set(paidMesses.map((m) => m.id));
  for (const extra of balances) {
    if (!paidIds.has(extra.messId)) {
      result.push({
        messId: extra.messId,
        messCode: extra.mess.code,
        messName: extra.mess.name,
        block: extra.mess.block,
        type: extra.mess.type,
        remainingCredits: extra.remainingCredits,
        updatedAt: extra.updatedAt,
      });
    }
  }

  return result;
}

/**
 * Sets or updates the student's remaining mess credit balance for a specific mess (by messId or messCode).
 */
export async function upsertMessCreditBalance(params: {
  userId: string;
  messId?: string;
  messCode?: string;
  remainingCredits: number;
}) {
  const prisma = getPrisma();
  const mess = params.messId
    ? await prisma.mess.findUnique({ where: { id: params.messId } })
    : params.messCode
      ? await prisma.mess.findUnique({ where: { code: params.messCode.toUpperCase() } })
      : null;

  if (!mess) throw Errors.notFound('Mess');

  const balance = await prisma.messCreditBalance.upsert({
    where: { userId_messId: { userId: params.userId, messId: mess.id } },
    update: { remainingCredits: params.remainingCredits },
    create: {
      userId: params.userId,
      messId: mess.id,
      remainingCredits: params.remainingCredits,
    },
    include: { mess: { select: { id: true, code: true, name: true, block: true, type: true } } },
  });

  return {
    messId: balance.messId,
    messCode: balance.mess.code,
    messName: balance.mess.name,
    block: balance.mess.block,
    type: balance.mess.type,
    remainingCredits: balance.remainingCredits,
    updatedAt: balance.updatedAt,
  };
}

/**
 * Initiates a mess credit purchase: atomically reserves an OPEN listing and creates a PENDING transaction.
 */
export async function buyMessCreditListing(params: {
  listingId: string;
  buyerId: string;
  buyerName: string;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const listing = await tx.messCreditListing.findUnique({
      where: { id: params.listingId },
      include: { mess: true },
    });
    if (!listing) throw Errors.notFound('Mess credit listing');
    if (listing.status !== 'OPEN') {
      throw Errors.conflict(`Listing is ${listing.status} and cannot be purchased.`);
    }
    if (listing.sellerId === params.buyerId) {
      throw Errors.badRequest('You cannot purchase your own mess credit listing.');
    }

    const reserved = await tx.messCreditListing.updateMany({
      where: { id: listing.id, status: 'OPEN' },
      data: { status: 'RESERVED' },
    });
    if (reserved.count === 0) {
      throw Errors.conflict('Listing was already reserved by another student.');
    }

    const transaction = await tx.messCreditTransaction.create({
      data: {
        listingId: listing.id,
        sellerId: listing.sellerId,
        buyerId: params.buyerId,
        messId: listing.messId,
        mealType: listing.mealType,
        creditsCount: listing.creditsCount,
        amountInr: listing.askingPriceInr,
        status: 'PENDING',
      },
      include: {
        mess: { select: { id: true, code: true, name: true, block: true } },
        seller: { select: { id: true, fullName: true, regNo: true, phone: true } },
        buyer: { select: { id: true, fullName: true, regNo: true } },
      },
    });

    const notification = await saveNotification({
      userId: listing.sellerId,
      module: 'DINING',
      eventType: 'MESS_CREDIT_PURCHASE_REQUEST',
      title: `Purchase request for ${listing.mess.name} credit`,
      body: `${params.buyerName} reserved ${listing.creditsCount} ${listing.mealType} credit(s) for ₹${listing.askingPriceInr}. Confirm transfer once handed over.`,
      requirementHint: {
        matchesRequirement: true,
        requirementReason: 'Active Mess Credit purchase request',
      },
      payload: { listingId: listing.id, transactionId: transaction.id },
    }, tx);
    return { transaction, notification };
  });

  publishNotification(result.notification);
  return result.transaction;
}

/**
 * Completes a PENDING mess credit transaction, transfers credit balances, and marks listing COMPLETED.
 */
export async function completeMessCreditTransaction(params: {
  transactionId: string;
  userId: string;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.messCreditTransaction.findUnique({
      where: { id: params.transactionId },
      include: { mess: true },
    });
    if (!existing) throw Errors.notFound('Mess credit transaction');
    if (existing.sellerId !== params.userId && existing.buyerId !== params.userId) {
      throw Errors.forbidden('Only the buyer or seller can complete this transaction.');
    }
    if (existing.status !== 'PENDING') {
      throw Errors.conflict(`Transaction is already ${existing.status}.`);
    }

    const claimed = await tx.messCreditTransaction.updateMany({
      where: { id: existing.id, status: 'PENDING' },
      data: { status: 'COMPLETED', transferredAt: new Date() },
    });
    if (claimed.count === 0) throw Errors.conflict('Transaction is no longer pending.');

    const debited = await tx.messCreditBalance.updateMany({
      where: {
        userId: existing.sellerId,
        messId: existing.messId,
        remainingCredits: { gte: existing.creditsCount },
      },
      data: { remainingCredits: { decrement: existing.creditsCount } },
    });
    if (debited.count === 0) {
      throw Errors.conflict('Seller no longer has enough remaining credits to complete transfer.');
    }

    await tx.messCreditBalance.upsert({
      where: { userId_messId: { userId: existing.buyerId, messId: existing.messId } },
      update: { remainingCredits: { increment: existing.creditsCount } },
      create: {
        userId: existing.buyerId,
        messId: existing.messId,
        remainingCredits: existing.creditsCount,
      },
    });

    await tx.messCreditListing.update({
      where: { id: existing.listingId },
      data: { status: 'COMPLETED' },
    });

    const transaction = await tx.messCreditTransaction.findUniqueOrThrow({
      where: { id: existing.id },
      include: {
        mess: { select: { id: true, code: true, name: true, block: true } },
        seller: { select: { id: true, fullName: true, regNo: true, phone: true } },
        buyer: { select: { id: true, fullName: true, regNo: true } },
      },
    });
    const notifications = [];
    for (const recipientId of [transaction.sellerId, transaction.buyerId]) {
      notifications.push(await saveNotification({
        userId: recipientId,
        module: 'DINING',
        eventType: 'MESS_CREDIT_TRANSFERRED',
        title: `Mess credit transfer completed (${transaction.mess.name})`,
        body: `${transaction.creditsCount} ${transaction.mealType} credit(s) transferred for ₹${transaction.amountInr}.`,
        requirementHint: {
          matchesRequirement: true,
          requirementReason: 'Completed Mess Credit transfer',
        },
        payload: { transactionId: transaction.id, listingId: transaction.listingId },
      }, tx));
    }
    return { transaction, notifications };
  });

  for (const notification of result.notifications) publishNotification(notification);
  return result.transaction;
}

/**
 * Cancels a PENDING mess credit transaction and reopens the listing to OPEN.
 */
export async function cancelMessCreditTransaction(params: {
  transactionId: string;
  userId: string;
}) {
  const prisma = getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.messCreditTransaction.findUnique({
      where: { id: params.transactionId },
      include: { mess: true },
    });
    if (!existing) throw Errors.notFound('Mess credit transaction');
    if (existing.sellerId !== params.userId && existing.buyerId !== params.userId) {
      throw Errors.forbidden('Only the buyer or seller can cancel this transaction.');
    }
    if (existing.status !== 'PENDING') {
      throw Errors.conflict(`Only PENDING transactions can be cancelled (current: ${existing.status}).`);
    }

    const claimed = await tx.messCreditTransaction.updateMany({
      where: { id: existing.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    if (claimed.count === 0) throw Errors.conflict('Transaction is no longer pending.');

    await tx.messCreditListing.update({
      where: { id: existing.listingId },
      data: { status: 'OPEN' },
    });

    const transaction = await tx.messCreditTransaction.findUniqueOrThrow({
      where: { id: existing.id },
      include: {
        mess: { select: { id: true, code: true, name: true, block: true } },
        seller: { select: { id: true, fullName: true, regNo: true, phone: true } },
        buyer: { select: { id: true, fullName: true, regNo: true } },
      },
    });
    const counterpartyId = transaction.sellerId === params.userId ? transaction.buyerId : transaction.sellerId;
    const notification = await saveNotification({
      userId: counterpartyId,
      module: 'DINING',
      eventType: 'MESS_CREDIT_TRANSACTION_CANCELLED',
      title: `Mess credit transaction cancelled (${transaction.mess.name})`,
      body: `The ${transaction.mealType} credit transaction was cancelled and the listing is open again.`,
      requirementHint: {
        matchesRequirement: true,
        requirementReason: 'Cancelled Mess Credit transaction',
      },
      payload: { transactionId: transaction.id, listingId: transaction.listingId },
    }, tx);
    return { transaction, notification };
  });

  publishNotification(result.notification);
  return result.transaction;
}

/**
 * Lists mess credit transaction history for a student (both purchases and sales).
 */
export async function listMessCreditTransactions(userId: string) {
  const prisma = getPrisma();
  return prisma.messCreditTransaction.findMany({
    where: {
      OR: [{ sellerId: userId }, { buyerId: userId }],
    },
    include: {
      mess: { select: { id: true, code: true, name: true, block: true } },
      seller: { select: { id: true, fullName: true, regNo: true, phone: true } },
      buyer: { select: { id: true, fullName: true, regNo: true } },
      listing: { select: { id: true, validDate: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function extractBillDate(rawText: string): string {
  const isoMatch = rawText.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  }
  const dmyMatch = rawText.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  }
  const textDateMatch = rawText.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s*(20\d{2})?\b/i
  );
  if (textDateMatch) {
    const day = Number(textDateMatch[1]);
    const month = MONTH_INDEX[textDateMatch[2]!.toLowerCase()];
    const year = textDateMatch[3] ? Number(textDateMatch[3]) : new Date().getFullYear();
    if (month !== undefined && day >= 1 && day <= 31) {
      return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return formatIsoDate(new Date());
}

const SKIP_LINE_REGEX =
  /\b(total|subtotal|sub-total|credits?\s*left|remaining|balance|avail(?:able)?|date|time|tax|gst|cgst|sgst|bill|receipt|invoice|thank\s*you|cashier|order|paid\s*mess|vit\s*vellore|qty|item|price|amount|debited|spent|used)\b/i;

export function parseMessBillText(rawText: string): {
  items: string[];
  creditsUsed: number | null;
  creditsLeft: number | null;
  consumedDate: string;
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const usedMatch = rawText.match(
    /(?:credits?\s*used|credits?\s*spent|total\s*(?:credits?|amount|bill)?|debited|deducted|grand\s*total)\s*[:-]?\s*(?:rs\.?|inr|₹)?\s*(\d{1,4})/i
  );
  const leftMatch = rawText.match(
    /(?:credits?\s*left|remaining\s*(?:credits?)?|balance|avail(?:able)?\s*(?:credits?)?)\s*[:-]?\s*(?:rs\.?|inr|₹)?\s*(\d{1,4})/i
  );

  const items: string[] = [];
  let summedItemPrices = 0;

  for (const line of lines) {
    if (SKIP_LINE_REGEX.test(line)) continue;
    // Strip leading index/bullet and trailing price/qty
    const priceMatch = line.match(/(?:rs\.?|inr|₹)?\s*(\d{1,4})(?:\.\d{1,2})?\s*$/i);
    const cleaned = line
      .replace(/^\d+[.)]\s*/, '')
      .replace(/[-–—:]\s*(?:rs\.?|inr|₹)?\s*\d+(?:\.\d{1,2})?\s*$/i, '')
      .replace(/\s+(?:rs\.?|inr|₹)?\s*\d+(?:\.\d{1,2})?\s*$/i, '')
      .trim();

    if (cleaned.length >= 2 && /[a-zA-Z]/.test(cleaned)) {
      items.push(cleaned);
      if (priceMatch) {
        summedItemPrices += Number(priceMatch[1]);
      }
    }
  }

  const creditsUsed = usedMatch
    ? Number(usedMatch[1])
    : summedItemPrices > 0
      ? summedItemPrices
      : null;
  const creditsLeft = leftMatch ? Number(leftMatch[1]) : null;

  return {
    items,
    creditsUsed,
    creditsLeft,
    consumedDate: extractBillDate(rawText),
  };
}

export async function scanMessBillImage(imageBase64: string) {
  const base64Payload = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buffer = Buffer.from(base64Payload, 'base64');
  if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
    throw Errors.badRequest('Bill photo must be a valid image up to 5 MB.');
  }

  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const {
      data: { text },
    } = await worker.recognize(buffer);
    return {
      rawText: text.trim(),
      ...parseMessBillText(text),
    };
  } finally {
    await worker.terminate();
  }
}

function currentMonthKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export async function getMonthlyCreditSummary(userId: string) {
  const prisma = getPrisma();
  const monthKey = currentMonthKey();
  const select = {
    monthlyCreditsTotal: true,
    monthlyCreditsRemaining: true,
    monthlyCreditsMonth: true,
  } as const;
  let user = await prisma.userProfile.findUniqueOrThrow({
    where: { id: userId },
    select,
  });

  let renewed = false;
  if (user.monthlyCreditsTotal > 0 && user.monthlyCreditsMonth !== monthKey) {
    const updated = await prisma.userProfile.updateMany({
      where: {
        id: userId,
        monthlyCreditsMonth: user.monthlyCreditsMonth,
        monthlyCreditsTotal: user.monthlyCreditsTotal,
      },
      data: {
        monthlyCreditsRemaining: user.monthlyCreditsTotal,
        monthlyCreditsMonth: monthKey,
      },
    });
    renewed = updated.count > 0;
    user = await prisma.userProfile.findUniqueOrThrow({ where: { id: userId }, select });
  }

  return {
    totalCredits: user.monthlyCreditsTotal,
    remainingCredits: user.monthlyCreditsRemaining,
    currentMonth: user.monthlyCreditsMonth ?? monthKey,
    renewed,
  };
}

export async function setMonthlyCreditTotal(userId: string, totalCredits: number) {
  const prisma = getPrisma();
  const monthKey = currentMonthKey();
  const updated = await prisma.userProfile.update({
    where: { id: userId },
    data: {
      monthlyCreditsTotal: totalCredits,
      monthlyCreditsRemaining: totalCredits,
      monthlyCreditsMonth: monthKey,
    },
    select: {
      monthlyCreditsTotal: true,
      monthlyCreditsRemaining: true,
      monthlyCreditsMonth: true,
    },
  });
  return {
    totalCredits: updated.monthlyCreditsTotal,
    remainingCredits: updated.monthlyCreditsRemaining,
    currentMonth: updated.monthlyCreditsMonth ?? monthKey,
  };
}

export async function recordMessCreditUsage(params: {
  userId: string;
  consumedDate: Date;
  items: string[];
  creditsUsed: number;
  source: 'BILL_SCAN' | 'MANUAL';
  rawBillText?: string;
}) {
  const prisma = getPrisma();
  const monthKey = currentMonthKey();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM user_profiles WHERE id = ${params.userId}::uuid FOR NO KEY UPDATE`;
    const user = await tx.userProfile.findUniqueOrThrow({
      where: { id: params.userId },
      select: {
        monthlyCreditsTotal: true,
        monthlyCreditsRemaining: true,
        monthlyCreditsMonth: true,
      },
    });

    if (user.monthlyCreditsTotal <= 0) {
      throw Errors.conflict('Set your monthly total credits first.');
    }

    const activeRemaining =
      user.monthlyCreditsMonth !== monthKey
        ? user.monthlyCreditsTotal
        : user.monthlyCreditsRemaining;

    if (activeRemaining < params.creditsUsed) {
      throw Errors.conflict(
        `Insufficient remaining credits (${activeRemaining} left).`
      );
    }

    const newRemaining = activeRemaining - params.creditsUsed;
    await tx.userProfile.update({
      where: { id: params.userId },
      data: {
        monthlyCreditsRemaining: newRemaining,
        monthlyCreditsMonth: monthKey,
      },
    });

    const log = await tx.messCreditUsageLog.create({
      data: {
        userId: params.userId,
        consumedDate: params.consumedDate,
        items: params.items,
        creditsUsed: params.creditsUsed,
        remainingCredits: newRemaining,
        source: params.source,
        rawBillText: params.rawBillText,
      },
    });

    return {
      log,
      summary: {
        totalCredits: user.monthlyCreditsTotal,
        remainingCredits: newRemaining,
        currentMonth: monthKey,
      },
    };
  });
}

export async function listMessCreditUsageLogs(userId: string) {
  const prisma = getPrisma();
  return prisma.messCreditUsageLog.findMany({
    where: { userId },
    orderBy: [{ consumedDate: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
}
