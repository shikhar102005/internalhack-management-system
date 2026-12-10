import type { Page } from 'playwright-core';
import type { UserProfile } from '../../generated/prisma/client.js';
import { Errors } from '../../lib/errors.js';
import { decryptVtopSecret, encryptVtopSecret } from './vtop-crypto.js';
import { captureVtopEvents, captureVtopTimetable, openEventListing, readVtopTimetablePage } from './vtop-portal-pages.mjs';
import type { VtopCookie } from './vtop-live.service.js';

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

interface VtopFeeds {
  events: PortalFeed<EventsSnapshot>;
  timetable: PortalFeed<TimetableSnapshot>;
}

interface VtopConnection {
  cookies: VtopCookie[];
  csrfToken: string;
  feeds?: VtopFeeds;
  registration?: string;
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
    return JSON.parse(decryptVtopSecret(encrypted)) as VtopConnection;
  } catch {
    return null;
  }
}

export function saveVtopConnection(connection: VtopConnection): string {
  return encryptVtopSecret(JSON.stringify(connection));
}

export function getVtopFeeds(user: UserProfile): VtopFeeds {
  const connection = user.vtopPortal === 'EVENTS_PORTAL' ? null : readVtopConnection(user.vtopCookiesEncrypted);
  if (connection?.feeds && connection.cookies.length) return connection.feeds;
  return {
    events: { state: connection?.feeds ? 'needs-sign-in' : 'not-connected', snapshot: connection?.feeds?.events.snapshot ?? null },
    timetable: { state: connection?.feeds ? 'needs-sign-in' : 'not-connected', snapshot: connection?.feeds?.timetable.snapshot ?? null },
  };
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
  return previous?.feeds ? saveVtopConnection({ ...previous, cookies: [], csrfToken: '' }) : null;
}

export interface VtopCaptureOptions {
  syncTimetable?: boolean;
  syncEvents?: boolean;
}

export async function captureVtopStudentData(
  page: Page,
  expectedRegistration?: string,
  cachedTimetable: TimetableSnapshot | null = null,
  options: VtopCaptureOptions = {}
): Promise<VtopStudentCapture | null> {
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

  return { registration: registration.toUpperCase(), events, timetable, timetableSkipped };
}
