import type { Page } from 'playwright-core';
import { z } from 'zod';
import type { UserProfile } from '../../generated/prisma/client.js';
import { Errors } from '../../lib/errors.js';
import { decryptVtopSecret, encryptVtopSecret } from './vtop-crypto.js';
import { captureVtopEvents, captureVtopTimetable, openEventListing, readVtopTimetablePage, registerVtopEventOnPage } from './vtop-portal-pages.mjs';
import type { VtopCookie } from './vtop-live.service.js';
import type { AcademicCalendarSnapshot } from '../../../shared/academic-calendar.js';

export const vtopStudentDashboard = 'https://vtop.vit.ac.in/vtop/content';

type EventsSnapshot = Awaited<ReturnType<typeof captureVtopEvents>>;
export type TimetableSnapshot = ReturnType<typeof readVtopTimetablePage>;

export interface VtopStudentCapture {
  registration?: string;
  events: EventsSnapshot | null;
  timetable: TimetableSnapshot | null;
  timetableSkipped?: boolean;
}

type PortalFeed<T> = { state: 'ready' | 'not-connected' | 'needs-sign-in' | 'unavailable'; snapshot: T | null };

const timetableTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const timetableSlot = z.object({
  courseCode: z.string().trim().min(1).max(16),
  courseTitle: z.string().trim().min(1).max(220),
  dayOfWeek: z.number().int().min(1).max(7),
  startTime: z.string().regex(timetableTime),
  endTime: z.string().regex(timetableTime),
  slotCode: z.string().trim().max(32),
  roomCode: z.string().trim().max(80),
  classType: z.string().trim().max(32),
}).strict().refine(slot => slot.startTime < slot.endTime, 'The class must end after it starts.');

export const vtopTimetableImport = z.object({
  semester: z.string().trim().min(1).max(160),
  semesterId: z.string().trim().max(64).optional(),
  slots: z.array(timetableSlot).min(1).max(200),
}).strict();

const importedTimetable = vtopTimetableImport.extend({
  source: z.literal('VTOP'),
  version: z.literal(1),
  capturedAt: z.iso.datetime(),
});

interface VtopFeeds {
  events: PortalFeed<EventsSnapshot>;
  timetable: PortalFeed<TimetableSnapshot> & { imported?: true };
}

interface VtopConnection {
  cookies: VtopCookie[];
  csrfToken: string;
  feeds?: VtopFeeds;
  registration?: string;
  calendar?: AcademicCalendarSnapshot;
}

const registrationPattern = /^\d{2}[A-Z]{2,5}\d{3,7}$/i;

export function expectedVtopRegistration(user: UserProfile, username: string, previous?: VtopConnection) {
  const verified = user.vitEmail.match(/(?:^|[._-])(\d{2}[A-Z]{2,5}\d{3,7})@vitstudent\.ac\.in$/i)?.[1];
  if (verified || previous?.registration) return verified ?? previous?.registration;
  const candidates = [username, user.regNo];
  return candidates.find((value) => value && registrationPattern.test(value)) ?? undefined;
}

export function readVtopConnection(encrypted: string | null): VtopConnection | null {
  if (!encrypted) return null;
  try {
    const connection = JSON.parse(decryptVtopSecret(encrypted)) as VtopConnection | null;
    return connection && Array.isArray(connection.cookies) ? connection : null;
  } catch {
    return null;
  }
}

export function saveVtopConnection(connection: VtopConnection): string {
  return encryptVtopSecret(JSON.stringify(connection));
}

export function getVtopFeeds(user: UserProfile, timetableImport?: unknown): VtopFeeds {
  const connection = user.vtopPortal === 'EVENTS_PORTAL' ? null : readVtopConnection(user.vtopCookiesEncrypted);
  const needsSignIn = Boolean(connection?.feeds || (!connection && user.vtopCookiesEncrypted && user.vtopPortal !== 'EVENTS_PORTAL'));
  const state = needsSignIn ? 'needs-sign-in' : 'not-connected';
  const feeds = connection?.feeds?.events && connection.feeds.timetable && connection.cookies?.length ? connection.feeds : {
    events: { state, snapshot: connection?.feeds?.events?.snapshot ?? null },
    timetable: { state, snapshot: connection?.feeds?.timetable?.snapshot ?? null },
  } as const;
  const savedImport = importedTimetable.safeParse(timetableImport);
  if (savedImport.success && (!feeds.timetable.snapshot || savedImport.data.capturedAt >= feeds.timetable.snapshot.capturedAt)) {
    return { ...feeds, timetable: { state: 'ready', snapshot: savedImport.data, imported: true } };
  }
  return feeds;
}

function refreshFeed<T>(snapshot: T | null | undefined, previous: PortalFeed<T> | undefined): PortalFeed<T> {
  if (snapshot) return { state: 'ready', snapshot };
  return { state: 'unavailable', snapshot: previous?.snapshot ?? null };
}

export function updateVtopFeeds(capture: VtopStudentCapture | undefined, previous?: VtopFeeds): VtopFeeds {
  return {
    events: refreshFeed(capture?.events, previous?.events),
    timetable: refreshFeed(capture?.timetable, previous?.timetable),
  };
}

export function expiredVtopConnection(encrypted: string | null): string | null {
  const previous = readVtopConnection(encrypted);
  return previous && (previous.feeds || previous.calendar)
    ? saveVtopConnection({ ...previous, cookies: [], csrfToken: '' }) : null;
}

export interface VtopCaptureOptions {
  syncTimetable?: boolean;
  syncEvents?: boolean;
}

export function markVtopEventRegistered(encrypted: string | null, eventId: string, _title?: string): string | null {
  const previous = readVtopConnection(encrypted);
  const eventsSnapshot = previous?.feeds?.events.snapshot;
  if (!previous?.feeds || !eventsSnapshot) return encrypted;
  const nextEvents = eventsSnapshot.events.map((event) =>
    event.id === eventId
      ? { ...event, registered: true }
      : event
  );
  return saveVtopConnection({
    ...previous,
    feeds: {
      ...previous.feeds,
      events: {
        ...previous.feeds.events,
        snapshot: { ...eventsSnapshot, events: nextEvents },
      },
    },
  });
}

export async function verifySignedInVtopStudent(page: Page, expectedRegistration?: string): Promise<string | null> {
  const portal = new URL(vtopStudentDashboard);
  if (new URL(page.url()).origin !== portal.origin) return null;
  const identity = await page.locator('#navbarDropdown').textContent({ timeout: 6000 }).catch(() => null);
  const registration = identity?.match(/\b([A-Z0-9]+)\s*\(STUDENT\)/i)?.[1];
  if (!registration) {
    if (/^\/vtop\/(?:open\/page|login|prelogin)\/?$/i.test(new URL(page.url()).pathname) ||
      await page.locator('input[type="password"], #gateProceed').first().isVisible()) return null;
    throw Errors.serviceUnavailable('Could not verify the signed-in VTOP student. Try again from Alerts & Account.');
  }
  if (expectedRegistration && registration.toUpperCase() !== expectedRegistration.toUpperCase()) {
    throw Errors.forbidden('VTOP signed in as a different student. Reconnect using your own VTOP registration number.');
  }
  return registration.toUpperCase();
}

export async function captureVtopStudentData(
  page: Page,
  expectedRegistration?: string,
  cachedTimetable: TimetableSnapshot | null = null,
  options: VtopCaptureOptions = {}
): Promise<VtopStudentCapture | null> {
  const registration = await verifySignedInVtopStudent(page, expectedRegistration);
  if (!registration) return null;

  const hasCachedTimetable = Boolean(cachedTimetable && Array.isArray(cachedTimetable.slots) && cachedTimetable.slots.length > 0);
  const shouldFetchTimetable = Boolean(options.syncTimetable) || !hasCachedTimetable;

  let timetable: TimetableSnapshot | null = cachedTimetable;
  let timetableSkipped = !shouldFetchTimetable;

  if (shouldFetchTimetable) {
    const timetableResult = await captureVtopTimetable(
      page,
      options.syncTimetable ? null : cachedTimetable
    ).catch(() => null);
    timetable = (timetableResult?.snapshot ?? (options.syncTimetable ? cachedTimetable : null)) as TimetableSnapshot | null;
    timetableSkipped = Boolean(timetableResult?.skipped);
  }

  let events: EventsSnapshot | null = null;
  if (options.syncEvents !== false) {
    events = await openEventListing(page)
      .catch(() =>
        page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 15_000 }).then(() => openEventListing(page))
      )
      .then(() => captureVtopEvents(page))
      .catch(() => null);
  }

  return { registration, events, timetable, timetableSkipped };
}

export async function registerVtopEventWithPage(
  page: Page,
  expectedRegistration: string | undefined,
  target: { eventId: string; title: string }
): Promise<{ registered: boolean; alreadyRegistered: boolean; message: string } | null> {
  const registration = await verifySignedInVtopStudent(page, expectedRegistration);
  if (!registration) return null;
  return await registerVtopEventOnPage(page, target);
}
