import { EventEmitter } from 'node:events';
import type {
  Notification,
  NotificationSurface,
  PlatformModule,
  Prisma,
} from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';
import { landingLogEventTypes, lostFoundMessageEvent, portalRegistrationLogPrefix } from '../../../shared/notification-events.js';
import { sortLandingNotifications } from './landing-notifications.js';
import {
  classifyNotification,
  DEFAULT_MODULE_PRIORITY,
  type RequirementEvaluation,
} from './notification.ranker.js';

export const notificationBus = new EventEmitter();
notificationBus.setMaxListeners(500);

export interface DispatchNotificationInput {
  userId: string;
  module: PlatformModule;
  eventType: string;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  requirementHint?: RequirementEvaluation;
  contextIds?: {
    messId?: string;
    askingPriceInr?: number;
    courseId?: string;
    laundryFacilityId?: string;
    eventId?: string;
  };
}

/**
 * Evaluates whether an event satisfies one of the student's active requirements in DB
 * (open lost/found reports, active mess credit watches, enrolled courses, laundry watches, event RSVPs).
 */
export async function evaluateActiveUserRequirement(
  userId: string,
  input: DispatchNotificationInput,
  prisma: Prisma.TransactionClient = getPrisma()
): Promise<RequirementEvaluation> {
  if (input.requirementHint) {
    return input.requirementHint;
  }

  const ctx = input.contextIds ?? {};

  if (input.module === 'DINING' && ctx.messId) {
    const watch = await prisma.messCreditWatch.findFirst({
      where: {
        userId,
        isActive: true,
        OR: [{ messId: ctx.messId }, { messId: null }],
        ...(ctx.askingPriceInr !== undefined
          ? { AND: [{ OR: [{ maxPriceInr: null }, { maxPriceInr: { gte: ctx.askingPriceInr } }] }] }
          : {}),
      },
    });
    if (watch) {
      return {
        matchesRequirement: true,
        requirementReason: 'Matches your active Mess Credit watch requirement',
      };
    }
  }

  if (input.module === 'ACADEMICS' && ctx.courseId) {
    const enrolled = await prisma.timetableSlot.findFirst({
      where: { userId, courseId: ctx.courseId },
    });
    if (enrolled) {
      return {
        matchesRequirement: true,
        requirementReason: 'Matches a course in your active VTOP timetable',
      };
    }
  }

  if (input.module === 'SERVICES' && ctx.laundryFacilityId) {
    const sub = await prisma.laundrySubscription.findFirst({
      where: { userId, facilityId: ctx.laundryFacilityId, isActive: true },
    });
    if (sub) {
      return {
        matchesRequirement: true,
        requirementReason: 'Matches your subscribed laundry facility alert',
      };
    }
  }

  if (input.module === 'EVENTS' && ctx.eventId) {
    const reg = await prisma.eventRegistration.findFirst({
      where: { userId, eventId: ctx.eventId, status: 'REGISTERED' },
    });
    if (reg) {
      return {
        matchesRequirement: true,
        requirementReason: 'Matches an event you are registered for',
      };
    }
  }

  return { matchesRequirement: false, requirementReason: null };
}

/**
 * Classifies and persists a notification using the caller's database transaction when provided.
 */
export async function saveNotification(
  input: DispatchNotificationInput,
  prisma: Prisma.TransactionClient = getPrisma()
): Promise<Notification> {
  const requirement = await evaluateActiveUserRequirement(input.userId, input, prisma);
  const preference = await prisma.notificationPreference.findUnique({
    where: { userId_module: { userId: input.userId, module: input.module } },
  });

  const classified = classifyNotification(input.module, requirement, preference ?? undefined);

  return prisma.notification.create({
    data: {
      userId: input.userId,
      module: input.module,
      eventType: input.eventType,
      title: input.title,
      body: input.body,
      payload: (input.payload ?? {}) as object,
      matchesRequirement: classified.matchesRequirement,
      requirementReason: classified.requirementReason,
      tier: classified.tier,
      userPrioritySnapshot: classified.userPrioritySnapshot,
      surface: classified.surface,
    },
  });
}

export function publishNotification(notification: Notification): void {
  if (notification.surface === 'HOME_PUSH') {
    notificationBus.emit(`user:${notification.userId}`, notification);
  }
}

export async function dispatchNotification(input: DispatchNotificationInput): Promise<Notification> {
  const notification = await saveNotification(input);
  publishNotification(notification);
  return notification;
}

/**
 * Fetches user notifications ranked strictly by Tier 1 (requirements) first,
 * then Tier 2 (user-configured priorityRank), flagged state, and recency.
 */
export async function getRankedNotifications(
  userId: string,
  filters: {
    surface?: NotificationSurface | 'ALL';
    module?: PlatformModule;
    unreadOnly?: boolean;
    limit?: number;
    view?: 'landing';
  } = {}
) {
  const prisma = getPrisma();
  const landing = filters.view === 'landing';
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      eventType: { not: lostFoundMessageEvent },
      ...(filters.surface && filters.surface !== 'ALL' ? { surface: filters.surface } : {}),
      ...(filters.module ? { module: filters.module } : {}),
      ...(filters.unreadOnly ? { isRead: false } : {}),
      ...(landing ? { NOT: [
        { eventType: { in: [...landingLogEventTypes] } },
        { eventType: 'EVENT_REGISTERED', title: { startsWith: portalRegistrationLogPrefix } },
      ] } : {}),
    },
    orderBy: [
      { tier: 'asc' },
      { userPrioritySnapshot: 'asc' },
      { isFlagged: 'desc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ],
    take: landing ? undefined : filters.limit ?? 50,
  });

  if (!landing) return rows;
  const sorted = await sortLandingNotifications(rows, userId);
  return filters.limit === undefined ? sorted : sorted.slice(0, filters.limit);
}

/**
 * Ensures a user has preference rows for all modules, returning sorted preferences.
 */
export async function getUserNotificationPreferences(userId: string) {
  const prisma = getPrisma();
  const existing = await prisma.notificationPreference.findMany({
    where: { userId },
    orderBy: { priorityRank: 'asc' },
  });

  if (existing.length === Object.keys(DEFAULT_MODULE_PRIORITY).length) {
    return existing;
  }

  const existingModules = new Set(existing.map((p) => p.module));
  const missing = (Object.keys(DEFAULT_MODULE_PRIORITY) as PlatformModule[]).filter(
    (m) => !existingModules.has(m)
  );

  if (missing.length > 0) {
    await prisma.notificationPreference.createMany({
      data: missing.map((module) => ({
        userId,
        module,
        priorityRank: DEFAULT_MODULE_PRIORITY[module],
        isPriority: DEFAULT_MODULE_PRIORITY[module] <= 3,
        isMuted: false,
        pushEnabled: true,
      })),
      skipDuplicates: true,
    });
  }

  return prisma.notificationPreference.findMany({
    where: { userId },
    orderBy: { priorityRank: 'asc' },
  });
}
