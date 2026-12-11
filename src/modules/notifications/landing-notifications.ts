import type { Notification } from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';
import { compareRequestPriority, type RequestPriority } from '../../../shared/notification-events.js';
import { sortRankedNotifications } from './notification.ranker.js';

type RequestKind = 'report' | 'match' | 'transaction' | 'listingInquiry' | 'interest' | 'registration' | 'meetup';
type RequestReference = { kind: RequestKind; id: string };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function requestReferences({ eventType, payload }: Pick<Notification, 'eventType' | 'payload'>): RequestReference[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  function reference(kind: RequestKind, key: string): RequestReference[] {
    const id = (payload as Record<string, unknown>)[key];
    return typeof id === 'string' && uuid.test(id) ? [{ kind, id: id.toLowerCase() }] : [];
  }
  switch (eventType) {
    case 'LOST_FOUND_MATCH':
    case 'LOST_FOUND_CONTACT':
      return [...reference('report', 'itemId'), ...reference('match', 'matchId')];
    case 'MESS_CREDIT_PURCHASE_REQUEST':
    case 'MESS_CREDIT_TRANSFERRED':
    case 'MESS_CREDIT_TRANSACTION_CANCELLED':
      return reference('transaction', 'transactionId');
    case 'MESS_CREDIT_INQUIRY':
    case 'MESS_CREDIT_STATUS':
      return reference('listingInquiry', 'listingId');
    case 'COLLABORATOR_INTEREST':
      return reference('interest', 'interestId');
    case 'EVENT_REGISTERED':
      return reference('registration', 'eventId');
    case 'MEETUP_JOINED':
      return reference('meetup', 'meetupId');
    default:
      return [];
  }
}

export async function sortLandingNotifications<T extends Pick<Notification,
  'id' | 'eventType' | 'payload' | 'tier' | 'createdAt' | 'userPrioritySnapshot' | 'isFlagged'
>>(rows: T[], userId: string) {
  const prisma = getPrisma();
  const references = new Map(rows.map((row) => [row.id, requestReferences(row)]));
  const byKind = new Map<RequestKind, Set<string>>();
  for (const refs of references.values()) {
    for (const { kind, id } of refs) {
      if (!byKind.has(kind)) byKind.set(kind, new Set());
      byKind.get(kind)!.add(id);
    }
  }
  const ids = (kind: RequestKind) => [...(byKind.get(kind) ?? [])];
  const select = { id: true, createdAt: true } as const;
  const [reports, matches, transactions, inquiries, interests, registrations, participants] = await Promise.all([
    byKind.has('report') ? prisma.lostFoundItem.findMany({
      where: { id: { in: ids('report') }, reporterId: userId }, select,
    }) : [],
    byKind.has('match') ? prisma.lostFoundMatch.findMany({
      where: { id: { in: ids('match') }, OR: [{ lostItem: { reporterId: userId } }, { foundItem: { reporterId: userId } }] },
      select: { id: true, lostItem: { select: { ...select, reporterId: true } }, foundItem: { select: { ...select, reporterId: true } } },
    }) : [],
    byKind.has('transaction') ? prisma.messCreditTransaction.findMany({
      where: { id: { in: ids('transaction') }, buyerId: userId }, select,
    }) : [],
    byKind.has('listingInquiry') ? prisma.messCreditInquiry.findMany({
      where: { listingId: { in: ids('listingInquiry') }, senderId: userId },
      select: { ...select, listingId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }) : [],
    byKind.has('interest') ? prisma.collaboratorInterest.findMany({
      where: { id: { in: ids('interest') }, userId }, select,
    }) : [],
    byKind.has('registration') ? prisma.eventRegistration.findMany({
      where: { eventId: { in: ids('registration') }, userId }, select: { ...select, eventId: true },
    }) : [],
    byKind.has('meetup') ? prisma.meetupParticipant.findMany({
      where: { meetupId: { in: ids('meetup') }, userId }, select: { meetupId: true, joinedAt: true },
    }) : [],
  ]);
  const priority = new Map<string, RequestPriority>();
  function add(kind: RequestKind, key: string, report: { id: string; createdAt: Date }) {
    const createdAt = report.createdAt instanceof Date && Number.isFinite(report.createdAt.getTime())
      ? report.createdAt.toISOString() : null;
    priority.set(`${kind}:${key}`, { id: report.id, createdAt });
  }
  for (const row of reports) add('report', row.id, row);
  for (const match of matches) {
    const report = [match.lostItem, match.foundItem].find((item) => item.reporterId === userId);
    if (report) add('match', match.id, report);
  }
  for (const row of transactions) add('transaction', row.id, row);
  for (const row of inquiries) {
    if (!priority.has('listingInquiry:' + row.listingId)) add('listingInquiry', row.listingId, row);
  }
  for (const row of interests) add('interest', row.id, row);
  for (const row of registrations) add('registration', row.eventId, row);
  for (const row of participants) add('meetup', row.meetupId, { id: row.meetupId, createdAt: row.joinedAt });

  return sortRankedNotifications(rows).map((row) => {
    const requestPriority = references.get(row.id)?.map(({ kind, id }) => priority.get(`${kind}:${id}`)).find(Boolean);
    return { ...row, requestPriority };
  }).sort((a, b) => compareRequestPriority(a.requestPriority, b.requestPriority));
}
