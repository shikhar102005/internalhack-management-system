import { tmpdir } from 'node:os';
import type { BrowserContext, Page } from 'playwright-core';
import type { Scheduler } from 'tesseract.js';
import {
  defaultNsVenueType, findNsAcademicBlock, findNsWorkCategory, nsOptionKey, nsVenueTypes,
  type NsAcademicBlock, type NsVenueType, type NsWorkCategory,
} from '../../../shared/ns-options.js';
import type { UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { expiredVtopConnection, readVtopConnection, vtopStudentDashboard } from './vtop-student-sync.js';
import { clearLiveVtopSession, getLiveVtopSession, getWarmBrowser, type VtopCookie } from './vtop-live.service.js';

import { fillNsPortalApplication, openNsForm } from './ns-portal.js';
export { fillNsPortalApplication, nsPortalSubmissionProblem, submitNsPortalForm } from './ns-portal.js';

export const legacyNsVenueTypes = ['AUDITORIUM', 'LIBRARY', 'OTHER'] as const;

export interface NsScannedFields {
  school?: string;
  faculty: string;
  venueType: NsVenueType;
  academicBlock?: NsAcademicBlock;
  venue: string;
  workRelatedTo: string;
  workCategory?: NsWorkCategory;
  briefDetail: string;
  fromDate: string;
  toDate: string;
  fromTime: string;
  toTime: string;
  rawText: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  scannerEngine: 'TESSERACT_OCR';
}

export interface NsFillInput {
  requestId?: string;
  school?: string;
  faculty: string;
  venueType: NsVenueType | typeof legacyNsVenueTypes[number];
  academicBlock?: NsAcademicBlock;
  venue?: string;
  workRelatedTo: string;
  briefDetail: string;
  fromDate: string;
  toDate: string;
  fromTime: string;
  toTime: string;
  targetUrl?: string;
  submit?: boolean;
}

export interface NsFillResult {
  ok: boolean;
  status: 'SENT' | 'SUBMITTED' | 'DRAFT' | 'FAILED' | 'UNCONFIRMED' | 'IN_PROGRESS';
  message: string;
  portalMessage?: string;
  sessionExpired?: boolean;
  durationMs: number;
  filledFields: string[];
  submissionId: string;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '').trim();
}

export interface NsAutofillAdapter {
  executeBrowserFill: (opts: {
    targetUrl: string;
    cookies: VtopCookie[];
    fields: NsFillInput;
    user: UserProfile;
  }) => Promise<{
    sent: boolean;
    unconfirmed?: boolean;
    filledFields: string[];
    message: string;
    portalMessage?: string;
  }>;
}

const vtopOrigin = new URL(vtopStudentDashboard).origin;

function assertSafeTargetUrl(url: string): void {
  if (url !== vtopStudentDashboard) throw Errors.badRequest('NS applications are submitted through the VTOP Student Portal.');
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeDateMatch(raw: string): string | null {
  const iso = raw.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    return `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`;
  }
  const dmy = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (dmy) {
    return `${dmy[3]}-${pad2(Number(dmy[2]))}-${pad2(Number(dmy[1]))}`;
  }
  const named = raw.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)[,\s]+(20\d{2})\b/i
  );
  if (named) {
    const month = MONTHS[named[2]!.toLowerCase()];
    if (month) {
      return `${named[3]}-${pad2(month)}-${pad2(Number(named[1]))}`;
    }
  }
  const monthFirst = raw.match(
    /\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?[,\s]+(20\d{2})\b/i
  );
  if (monthFirst) {
    const month = MONTHS[monthFirst[1]!.toLowerCase()];
    if (month) {
      return `${monthFirst[3]}-${pad2(month)}-${pad2(Number(monthFirst[2]))}`;
    }
  }
  return null;
}

function to24HourTime(hourText: string, minuteText: string | undefined, period: string): string | null {
  const hour = Number(hourText);
  const minute = Number(minuteText ?? '0');
  if (hour < 1 || hour > 12 || minute > 59) return null;
  return `${pad2(hour % 12 + (period.toLowerCase() === 'pm' ? 12 : 0))}:${pad2(minute)}`;
}

const datePattern = /\b(?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+[,\s]+20\d{2}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?[,\s]+20\d{2})\b/gi;
const timePattern = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/gi;
const fieldLabels = {
  school: '(?:schools?|select school)',
  faculty: String.raw`(?:faculty(?:\s*[/&-]\s*coordinator|\s+coordinator)?|coordinator|advisor|mentor|in-?charge|approved by|permitted by)`,
  venue: String.raw`(?:venue\s*[/&-]\s*room|select venue|venue|location|room|hall)`,
  venueType: 'venue type',
  academicBlock: '(?:select academic block|academic block|building|block)',
  work: String.raw`(?:event|club|chapter|work(?:\s*related\s*to)?|purpose|subject|hackathon|workshop)`,
  detail: String.raw`(?:brief(?:\s+details?(?: on work)?)?|details?|description|remarks|reason|note)`,
  fromDate: '(?:from date|start date|from)',
  toDate: '(?:to date|end date|to)',
  fromTime: '(?:from time|time from|start time)',
  toTime: '(?:to time|time to|end time)',
  time: '(?:time|timings|hours)',
};

function noticeField(lines: string[], label: string): string {
  const field = new RegExp(`^${label}\\s*(?:[:–—-]\\s*(.*))?$`, 'i');
  const otherField = new RegExp(`^(?:${Object.values(fieldLabels).join('|')})(?:\\s*[:–—-]|$)`, 'i');
  for (const [index, line] of lines.entries()) {
    const match = line.match(field);
    if (match?.[1]) return match[1];
    const next = lines[index + 1];
    if (match && next && !otherField.test(next)) return next;
  }
  return '';
}

function noticeDates(text: string): string[] {
  return [...text.matchAll(datePattern)].flatMap(([value]) => {
    const normalized = normalizeDateMatch(value);
    if (!normalized) return [];
    const date = new Date(`${normalized}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === normalized ? [normalized] : [];
  });
}

function noticeTimes(text: string): string[] {
  return [...text.matchAll(timePattern)].flatMap(([, hour, minute, period, hour24, minute24]) => {
    const time = hour && period ? to24HourTime(hour, minute, period) : `${pad2(Number(hour24))}:${minute24}`;
    return time ? [time] : [];
  });
}

export function parseNsNoticeText(rawText: string): NsScannedFields {
  const cleaned = rawText.replace(/\r/g, '').trim();
  const lines = cleaned.split(/\n| {3,}/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const school = noticeField(lines, fieldLabels.school);
  const faculty = noticeField(lines, fieldLabels.faculty) ||
    cleaned.match(/\b(?:Dr|Prof)\.? +[A-Z][a-zA-Z.]+(?: +[A-Z][a-zA-Z.]+){0,3}/)?.[0] || '';
  const venue = noticeField(lines, fieldLabels.venue) ||
    cleaned.match(/\b(?:SJTA?|PRPA?|TTA?|SMV|CDMM|GDN|MB|CBMR)[-\s]?\d{2,4}[A-Z]?\b|\b(?:Anna|CS|Ambedkar|Sarojini|Homi\s+Bhabha)\s+(?:Auditorium|Hall)\b/i)?.[0] || '';
  const namedVenueType = noticeField(lines, fieldLabels.venueType);
  const venueSearch = namedVenueType || venue;
  const listedType = (Object.keys(nsVenueTypes) as NsVenueType[]).find((type) =>
    nsOptionKey(nsVenueTypes[type]) === nsOptionKey(venueSearch));
  const venueType = listedType ?? (/\blab\b|laboratory|makerspace/i.test(venueSearch) ? 'LAB' : defaultNsVenueType);
  const academicBlock = findNsAcademicBlock(noticeField(lines, fieldLabels.academicBlock)) ?? findNsAcademicBlock(venue);
  const workRelatedTo = noticeField(lines, fieldLabels.work) ||
    lines.find((line) => /\b(?:IEEE|ACM|CSI|GDG|hackathon|workshop|chapter)\b/i.test(line) && !line.includes(':')) || '';
  const briefDetail = noticeField(lines, fieldLabels.detail);

  const dates = [...new Set(noticeDates(cleaned))];
  const fromDate = noticeDates(noticeField(lines, fieldLabels.fromDate))[0] ?? dates[0] ?? '';
  const explicitEnd = noticeDates(noticeField(lines, fieldLabels.toDate))[0];
  const timeRange = noticeField(lines, fieldLabels.time);
  const times = noticeTimes(timeRange || cleaned);
  const fromTime = noticeTimes(noticeField(lines, fieldLabels.fromTime))[0] ?? times[0] ?? '';
  const toTime = noticeTimes(noticeField(lines, fieldLabels.toTime))[0] ?? times[1] ?? '';
  let toDate = explicitEnd ?? dates.find((date) => date >= fromDate && date !== fromDate) ?? fromDate;
  if (!explicitEnd && fromDate && toDate === fromDate && fromTime && toTime && toTime < fromTime) {
    const nextDay = new Date(`${fromDate}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    toDate = nextDay.toISOString().slice(0, 10);
  }

  const hits = [faculty, venue, workRelatedTo, briefDetail, fromDate && toDate, fromTime && toTime].filter(Boolean).length;
  return {
    school: school.slice(0, 80) || undefined,
    faculty: faculty.slice(0, 120),
    venueType,
    academicBlock,
    venue: venue.slice(0, 120),
    workRelatedTo: workRelatedTo.slice(0, 150),
    workCategory: findNsWorkCategory(workRelatedTo),
    briefDetail: briefDetail.slice(0, 500),
    fromDate, toDate, fromTime, toTime,
    rawText: cleaned,
    confidence: hits === 6 ? 'HIGH' : hits >= 3 ? 'MEDIUM' : 'LOW',
    scannerEngine: 'TESSERACT_OCR',
  };
}

let cachedTesseractScheduler: Promise<Scheduler> | null = null;

async function getTesseractScheduler() {
  if (!cachedTesseractScheduler) {
    cachedTesseractScheduler = (async () => {
      const { createScheduler, createWorker } = await import('tesseract.js');
      const scheduler = createScheduler();
      const worker = await createWorker('eng', undefined, { cachePath: tmpdir() });
      scheduler.addWorker(worker);
      return scheduler;
    })().catch((err) => {
      cachedTesseractScheduler = null;
      throw err;
    });
  }
  return cachedTesseractScheduler;
}

export const maxNsImageBytes = 8 * 1024 * 1024;

export async function scanNsNoticeImage(imageDataUrl: string): Promise<NsScannedFields> {
  const match = imageDataUrl.match(/^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) throw Errors.badRequest('Upload a valid PNG, JPG, or WebP image.');
  const buffer = Buffer.from(match[1]!, 'base64');
  if (!buffer.length || buffer.length > maxNsImageBytes) {
    throw Errors.badRequest('Image must be non-empty and at most 8 MB.');
  }

  try {
    const scheduler = await getTesseractScheduler();
    const result = await scheduler.addJob('recognize', buffer);
    return parseNsNoticeText(result.data.text);
  } catch {
    throw Errors.badRequest('Could not read this image. Try a clearer PNG, JPG, or WebP screenshot.');
  }
}

export const defaultNsAdapter: NsAutofillAdapter = {
  async executeBrowserFill({ targetUrl, cookies, fields, user }) {
    assertSafeTargetUrl(targetUrl);
    const live = getLiveVtopSession(user.id);
    let contextToClose: BrowserContext | undefined;
    let page: Page | undefined;
    try {
      const context = live?.context ?? await (await getWarmBrowser()).newContext();
      if (!live) {
        contextToClose = context;
        const allowed = cookies.filter((cookie) => !cookie.domain || /^\.?((?:vtop\.)?vit\.ac\.in)$/i.test(cookie.domain));
        await context.addCookies(allowed.map((cookie) => cookie.domain && cookie.path
          ? { ...cookie, domain: cookie.domain, path: cookie.path }
          : { name: cookie.name, value: cookie.value, url: vtopStudentDashboard }));
      }
      page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.route((url) => url.origin !== vtopOrigin, (route) => route.abort());
      const form = await openNsForm(page, user);
      return await fillNsPortalApplication(page, form, fields);
    } finally {
      if (contextToClose) await contextToClose.close().catch(() => undefined);
      else await page?.close().catch(() => undefined);
    }
  },
};

let activeNsAdapter: NsAutofillAdapter = defaultNsAdapter;

export function setNsAutofillAdapterForTest(adapter: NsAutofillAdapter | null): void {
  activeNsAdapter = adapter ?? defaultNsAdapter;
}

/**
 * Ensures the NS_LATE_HOUR form template exists and executes fast Playwright form autofill
 * using the student's active encrypted VTOP session, then dispatches a success/failure notification.
 */
export async function fillNsFormWithPlaywright(
  user: UserProfile,
  input: NsFillInput
): Promise<NsFillResult> {
  const startedAt = Date.now();
  const prisma = getPrisma();

  const targetUrl = input.targetUrl ?? vtopStudentDashboard;
  assertSafeTargetUrl(targetUrl);
  function existingResult(prior: { id: string; filledData: unknown }): NsFillResult {
    const data = prior.filledData as { result?: NsFillResult } | null;
    return data?.result ?? {
      ok: false, status: 'IN_PROGRESS', filledFields: [], durationMs: 0, submissionId: prior.id,
      message: 'This application already started. Check VTOP or your submission history before applying again.',
    };
  }
  const findPrior = () => prisma.formAutofillSubmission.findFirst({ where: { id: input.requestId, userId: user.id } });
  if (input.requestId) {
    const prior = await findPrior();
    if (prior) return existingResult(prior);
  }

  const template = await prisma.formTemplate.upsert({
    where: { code: 'NS_LATE_HOUR' },
    update: {},
    create: {
      code: 'NS_LATE_HOUR',
      title: 'VIT NS / Late Hour Permission Form',
      description: 'Automated late-hour campus permission form filled from scanned notices.',
      schemaJson: {
        requiredFields: [
          'regNo',
          'fullName',
          'faculty',
          'venueType',
          'workRelatedTo',
          'briefDetail',
          'fromDate',
          'toDate',
          'fromTime',
          'toTime',
        ],
      },
    },
  });

  const cookies = readVtopConnection(user.vtopCookiesEncrypted)?.cookies ?? [];
  const filledData = { ...input, regNo: user.regNo, fullName: user.fullName, targetUrl };
  let submission;
  try {
    submission = await prisma.formAutofillSubmission.create({
      data: {
        id: input.requestId,
        templateId: template.id,
        userId: user.id,
        filledData,
        status: 'IN_PROGRESS',
      },
    });
  } catch (error) {
    if (!input.requestId || (error as { code?: string }).code !== 'P2002') throw error;
    const prior = await findPrior();
    if (!prior) throw Errors.conflict('This application ID is already in use.');
    return existingResult(prior);
  }

  let status: NsFillResult['status'] = 'FAILED';
  let filledFields: string[] = [];
  let message: string;
  let portalMessage: string | undefined;
  let sessionExpired = false;

  try {
    if (activeNsAdapter === defaultNsAdapter &&
      (user.vtopPortal === 'EVENTS_PORTAL' || (!cookies.length && !getLiveVtopSession(user.id)))) {
      throw Errors.unauthorized('Connect the VTOP Student Portal in Alerts & Account before applying.');
    }
    const result = await activeNsAdapter.executeBrowserFill({
      targetUrl,
      cookies,
      fields: input,
      user,
    });
    filledFields = result.filledFields;
    portalMessage = result.portalMessage;
    status = result.sent ? 'SENT' : result.unconfirmed ? 'UNCONFIRMED' :
      input.submit === false && filledFields.length > 0 ? 'DRAFT' : 'FAILED';
    message = result.message;
  } catch (err: unknown) {
    const diagnostic = err instanceof Error ? stripAnsi(err.message) : '';
    message = err instanceof AppError ? err.message : 'VTOP autofill could not finish. Try again or open the Late Hour Request form in VTOP.';
    if ((err instanceof AppError && err.statusCode === 401) || /Access Denied|session expired|login required/i.test(diagnostic)) {
      sessionExpired = true;
      if (!(err instanceof AppError)) message = 'VTOP session expired. Reconnect VTOP in Alerts & Account.';
      clearLiveVtopSession(user.id);
      await prisma.userProfile
        ?.update?.({ where: { id: user.id, vtopCookiesEncrypted: user.vtopCookiesEncrypted },
          data: { vtopCookiesEncrypted: expiredVtopConnection(user.vtopCookiesEncrypted) } })
        ?.catch(() => undefined);
    }
  }

  const result: NsFillResult = {
    ok: status === 'SENT' || status === 'DRAFT',
    status,
    message,
    portalMessage,
    ...(sessionExpired ? { sessionExpired: true } : {}),
    durationMs: Date.now() - startedAt,
    filledFields,
    submissionId: submission.id,
  };

  await prisma.formAutofillSubmission.update({
    where: { id: submission.id },
    data: { status, filledData: { ...filledData, result } as object },
  });

  if (input.submit !== false) {
    await dispatchNotification({
      userId: user.id,
      module: 'INTEGRATION',
      eventType: status === 'SENT' ? 'NS_AUTOFILL_SUCCESS' : status === 'UNCONFIRMED' ? 'NS_AUTOFILL_UNCONFIRMED' : 'NS_AUTOFILL_FAILED',
      title: status === 'SENT' ? 'NS Application Sent to VTOP' : status === 'UNCONFIRMED' ? 'NS Application Connection Issue' : 'NS Application Failed',
      body: `${input.workRelatedTo}: ${message}${portalMessage ? ` VTOP: ${portalMessage}` : ''}`,
      payload: { submissionId: submission.id, status, filledFields, portalMessage },
    }).catch(() => undefined);
  }
  return result;
}
