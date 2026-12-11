import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isPortalLog } from '../../shared/notification-events.js';
import { getRankedNotifications } from '../../src/modules/notifications/notification.service.js';

const prisma = vi.hoisted(() => ({
  notification: { findMany: vi.fn() },
  lostFoundItem: { findMany: vi.fn() },
  messCreditTransaction: { findMany: vi.fn() },
}));
vi.mock('../../src/lib/prisma.js', () => ({ getPrisma: () => prisma }));

const oldest = '00000000-0000-4000-8000-000000000001';
const sameTime = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const missing = '00000000-0000-4000-8000-000000000004';
const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const make = (id: string, requestId: string | undefined, day: number, extra = {}) => ({
  id, userId: 'a', title: id, eventType: 'LOST_FOUND_CONTACT', payload: { itemId: requestId },
  createdAt: at(day), tier: 2, userPrioritySnapshot: 5, isFlagged: false, ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
  prisma.lostFoundItem.findMany.mockImplementation(({ where }) =>
    where.reporterId === 'a' ? [{ id: oldest, createdAt: at(1) }, { id: sameTime, createdAt: at(1) }]
      : [{ id: other, createdAt: at(2) }]);
});

describe('Landing notification priority', () => {
  it('orders each user’s requests by original date and ID, then applies the limit', async () => {
    prisma.notification.findMany.mockResolvedValue([
      make('priority-normal', other, 11, { tier: 1 }),
      make('different-request-same-date', sameTime, 11),
      make('other-notification-on-first-request', oldest, 10, { isRead: true }),
      make('deleted-request', missing, 9),
      make('recent-update-on-first-request', oldest, 11),
      make('general', undefined, 8, { eventType: 'ANNOUNCEMENT' }),
    ]);
    const first = await getRankedNotifications('a', { view: 'landing', limit: 3 });
    expect(first.map(({ id }) => id)).toEqual([
      'recent-update-on-first-request', 'other-notification-on-first-request', 'different-request-same-date',
    ]);
    expect(first[1]).toMatchObject({ isRead: true, requestPriority: { id: oldest, createdAt: at(1).toISOString() } });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: undefined }));
    expect(prisma.lostFoundItem.findMany).toHaveBeenCalledOnce();

    const all = await getRankedNotifications('a', { view: 'landing' });
    expect(all.slice(3).map(({ id }) => id)).toEqual(['priority-normal', 'deleted-request', 'general']);
    expect(all[4]).not.toHaveProperty('requestPriority.id');
    const switched = await getRankedNotifications('b', { view: 'landing' });
    expect(switched[0]).toMatchObject({ id: 'priority-normal', requestPriority: { id: other } });
    expect(switched.find(({ id }) => id === 'recent-update-on-first-request')).not.toHaveProperty('requestPriority.id');
    expect(prisma.notification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'b' }),
    }));
  });

  it('excludes portal logs before ranking and keeps the main feed query compatible', async () => {
    prisma.notification.findMany.mockResolvedValue([]);
    expect(await getRankedNotifications('a', { view: 'landing', unreadOnly: true })).toEqual([]);
    expect(prisma.notification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { userId: 'a', isRead: false, eventType: { not: 'LOST_FOUND_CONTACT' }, NOT: [
        { eventType: { in: expect.arrayContaining(['VTOP_SYNCED', 'NS_AUTOFILL_FAILED']) } },
        { eventType: 'EVENT_REGISTERED', title: { startsWith: 'Registered on VTOP:' } },
      ] },
    }));
    expect(isPortalLog({ eventType: 'EVENT_REGISTERED', title: 'Registered on VTOP: VIT Fest' })).toBe(true);
    expect(isPortalLog({ eventType: 'EVENT_REGISTERED', title: 'Registration confirmed' })).toBe(false);
    await getRankedNotifications('a');
    expect(prisma.notification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { userId: 'a', eventType: { not: 'LOST_FOUND_CONTACT' } }, take: 50,
    }));
  });
});
