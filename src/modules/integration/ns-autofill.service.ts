import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { load } from 'cheerio';
import type { Browser, BrowserContext, Dialog, Locator, Page, Request } from 'playwright-core';
import type { Scheduler } from 'tesseract.js';
import {
  defaultNsVenueType, findNsAcademicBlock, findNsWorkCategory, nsAcademicBlockNames, nsOptionKey, nsVenueTypes,
  type NsAcademicBlock, type NsVenueType, type NsWorkCategory,
} from '../../../shared/ns-options.js';
import type { UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { expectedVtopRegistration, expiredVtopConnection, readVtopConnection, vtopStudentDashboard } from './vtop-student-sync.js';
import { clearLiveVtopSession, getLiveVtopSession, type VtopCookie } from './vtop-live.service.js';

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

let sharedBrowserPromise: Promise<Browser> | null = null;

async function getWarmBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = (async () => {
      const { chromium } = await import('playwright-core');
      for (const channel of ['msedge', 'chrome'] as const) {
        try {
          const browser = await chromium.launch({
            headless: true,
            channel,
            args: ['--no-sandbox'],
          });
          browser.on('disconnected', () => {
            sharedBrowserPromise = null;
          });
          return browser;
        } catch {
          // Try next installed browser channel
        }
      }
      const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
      browser.on('disconnected', () => {
        sharedBrowserPromise = null;
      });
      return browser;
    })().catch((err) => {
      sharedBrowserPromise = null;
      throw err;
    });
  }
  return sharedBrowserPromise;
}

async function openNsForm(page: Page, user: UserProfile): Promise<Locator> {
  await page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  if (new URL(page.url()).origin !== vtopOrigin || /\/vtop\/(?:login|open\/page|prelogin)\/?$/i.test(new URL(page.url()).pathname)) {
    throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
  }
  const identity = await page.locator('#navbarDropdown').textContent({ timeout: 8000 }).catch(() => null);
  const regNo = identity?.match(/\b([A-Z0-9]+)\s*\(STUDENT\)/i)?.[1];
  if (!regNo) throw Errors.unauthorized('VTOP student session could not be verified. Reconnect VTOP in Alerts & Account.');
  const expected = expectedVtopRegistration(user, user.vtopUsername ?? '', readVtopConnection(user.vtopCookiesEncrypted) ?? undefined);
  if (expected && expected.toUpperCase() !== regNo.toUpperCase()) {
    throw Errors.forbidden('VTOP signed in as a different student. Connect your student portal in Alerts & Account.');
  }

  const lateHourLink = page.locator('a,button').filter({ hasText: /^\s*Late\s+Hour\s+Request\s*$/i }).first();
  await lateHourLink.waitFor({ state: 'attached' });
  if (!await lateHourLink.isVisible()) {
    const services = page.locator('.hmenuItem').filter({ hasText: /(?:online\s+)?services/i }).first();
    if (await services.count() && await services.getAttribute('aria-expanded') !== 'true') await services.click();
  }
  await lateHourLink.press('Enter');

  const request = page.locator('a,button').filter({ hasText: /^\s*Request\s+Permission\s*$/i })
    .or(page.locator('input[value="Request Permission" i]')).filter({ visible: true }).first();
  await request.press('Enter');

  const brief = page.locator('textarea').filter({ visible: true }).first();
  const blocked = page.getByText(/already\s+(?:an?\s+)?approved request|one request at a time|(?:not eligible|not allowed) to (?:apply|request)/i)
    .filter({ visible: true }).first();
  await brief.or(blocked).first().waitFor({ state: 'visible' });
  if (await blocked.isVisible()) throw Errors.conflict(`VTOP: ${(await blocked.innerText()).trim()}`);
  const form = brief.locator('xpath=ancestor::form[1]');
  if (await form.count() !== 1) throw Errors.serviceUnavailable('VTOP loaded the page but the late-hour application form could not be identified.');
  return form;
}

export function nsPortalSubmissionProblem(body: string) {
  if (!body.trim()) return undefined;
  const $ = load(body);
  if ($('#vtopLoginForm, #gateProceed').length) return { sessionExpired: true };

  $('script, style, template, [hidden], [aria-hidden="true"]').remove();
  const text = (value: string) => value.replace(/\s+/g, ' ').trim();
  const notice = $(
    '.alert-danger, .alert-warning, .invalid-feedback, .text-danger, #errorMessage, h3, h4, h5, h6, [role="alert"]',
  ).map((_, element) => text($(element).text())).get();
  const shortReply = text($('body').text());
  if (shortReply.length <= 350 && !$('form, table').length) notice.push(shortReply);
  const expired = /\b(?:session\s+(?:has\s+)?expired|login required|please (?:log|sign) in again)\b/i;
  if (notice.some((message) => expired.test(message))) return { sessionExpired: true };

  const rejection = /\b(?:already[^.]*\b(?:request|applied|submitted|exists)\b|one request at a time|not\s+(?:(?:been|successfully)\s+)*(?:allowed|eligible|accepted|submitted|saved|applied|available|valid|enabled|permitted)|must be|denied|failed|unsuccessful|invalid|rejected|required|unable to|cannot|could not|please\s+(?:select|enter|choose)|(?:server|application|validation|unexpected|internal) error)\b/i;
  const message = notice.find((value) => value && value.length <= 500 && rejection.test(value));
  return message ? { sessionExpired: false, message } : undefined;
}

export async function submitNsPortalForm(page: Page, form: Locator) {
  const lateHourSubmitPath = '/vtop/hostels/late/hour/student/request/8';
  const portalSubmit = form.locator('button#submitButton1[data-urltext$="hostels/late/hour/student/request/8"]');
  const submit = await portalSubmit.count() === 1 ? portalSubmit : form.locator('button,input[type="submit"],input[type="button"]').filter({
    hasText: /^\s*(?:Submit(?:\s+Request)?|Apply(?:\s+Now)?)\s*$/i,
  }).or(form.locator('input[value="Submit" i],input[value="Submit Request" i],input[value="Apply" i]')).filter({ visible: true });
  if (await submit.count() !== 1 || !await submit.isVisible() || !await submit.isEnabled()) {
    return { sent: false, message: 'VTOP did not expose an enabled Submit Request button.' };
  }

  function isSubmission(request: Request) {
    const url = new URL(request.url());
    return request.method() === 'POST' && url.origin === vtopOrigin && url.pathname === lateHourSubmitPath;
  }
  let started = false;
  const onRequest = (request: Request) => { if (isSubmission(request)) started = true; };
  const onDialog = async (dialog: Dialog) => {
    if (dialog.type() === 'confirm' && /\b(?:apply|submit)\b/i.test(dialog.message())) await dialog.accept();
    else await dialog.dismiss();
  };
  page.on('request', onRequest);
  page.on('dialog', onDialog);
  try {
    const reply = page.waitForResponse((response) => isSubmission(response.request()), { timeout: 15000 }).catch(() => null);
    // Enter activates the actual button even when VTOP's sticky navigation covers it.
    await submit.press('Enter', { timeout: 5000 });
    const response = await reply;
    if (response?.status() === 401) throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
    if (response?.ok()) {
      const body = await Promise.race([response.text().catch(() => ''), delay(5000, '', { ref: false })]);
      const problem = nsPortalSubmissionProblem(body);
      if (problem?.sessionExpired) throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
      if (problem?.message) return { sent: false, portalMessage: problem.message, message: 'VTOP rejected the late-hour application.' };
      return { sent: true, message: 'Late-hour application sent to VTOP.' };
    }
    if (response && response.status() >= 400 && response.status() < 500) {
      return { sent: false, message: `VTOP refused the application request (HTTP ${response.status()}).` };
    }
    if (response) return { sent: false, unconfirmed: true, message: `VTOP returned HTTP ${response.status()} while handling the application.` };
  } catch (error) {
    if (error instanceof AppError) throw error;
  } finally {
    page.off('request', onRequest);
    page.off('dialog', onDialog);
  }
  return started
    ? { sent: false, unconfirmed: true, message: 'The connection to VTOP timed out during submission.' }
    : { sent: false, message: 'The VTOP form could not send the application.' };
}

export async function fillNsPortalApplication(page: Page, form: Locator, fields: NsFillInput) {
  function to12HourVariants(hhmm: string): string[] {
    const [hStr, mStr] = hhmm.split(':');
    const h = Number(hStr ?? 0);
    const m = mStr ?? '00';
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return [
      hhmm,
      `${String(h12).padStart(2, '0')}:${m} ${period}`,
      `${h12}:${m} ${period}`,
    ];
  }

  function toDmyDate(iso: string): string {
    const [y, m, d] = iso.split('-');
    return y && m && d ? `${d}-${m}-${y}` : iso;
  }

  interface NsControl {
    key: string;
    labelPatterns: string[];
    fallbackSelectors: string[];
    preferredValues: string[];
    date?: boolean;
    code?: boolean;
    waitForOptions?: boolean;
  }

  function formControls(opts: NsControl) {
    const labels = new RegExp(opts.labelPatterns.join('|'), 'i');
    return form.getByLabel(labels).or(form.locator(opts.fallbackSelectors.join(', '))).filter({ visible: true });
  }

  async function selectPortalOption(control: Locator, value: string) {
    if (await control.inputValue() === value) return true;
    const { action, section } = await control.evaluate((element) => ({
      action: element.getAttribute('data-urltext'),
      section: element.getAttribute('data-effectdivision'),
    }));
    const endpoint = action ? new URL(action, vtopStudentDashboard) : null;
    const target = section ? page.locator(`[id=${JSON.stringify(section)}]`) : null;
    if (!endpoint || endpoint.origin !== vtopOrigin || !target || await target.count() !== 1) {
      await control.selectOption(value);
      return await control.inputValue() === value;
    }

    const original = await target.evaluateHandle((element) => element.firstElementChild);
    try {
      const response = page.waitForResponse((reply) => {
        const url = new URL(reply.url());
        return url.origin === endpoint.origin && url.pathname === endpoint.pathname;
      }, { timeout: 7500 }).catch(() => null);
      await control.selectOption(value);
      const reply = await response;
      if (!reply?.ok()) return false;
      await page.waitForFunction(({ id, original }) => {
        const section = document.getElementById(id);
        return section && (original ? !original.isConnected : Boolean(section.firstElementChild));
      }, { id: section!, original }, { timeout: 5000 });
      return await control.inputValue() === value;
    } finally {
      await original.dispose();
    }
  }

  async function fillLabeledControl(opts: NsControl): Promise<boolean> {
    if (!opts.preferredValues.some((value) => value.trim())) return false;
    const controls = formControls(opts);
    const timeout = opts.waitForOptions ? 4000 : 0;
    try {
      if (timeout) await controls.first().waitFor({ state: 'visible', timeout });
      if (await controls.count() !== 1) return false;
      const loc = controls.first();
      const meta = await loc.evaluate((el) => ({
        tag: el.tagName.toLowerCase(), type: (el as HTMLInputElement).type,
        readOnly: (el as HTMLInputElement).readOnly,
        format: el.getAttribute('placeholder') ?? el.getAttribute('data-date-format') ?? '',
      }));
      if (meta.tag === 'select') {
        const normalize = opts.key === 'faculty'
          ? (value: string) => nsOptionKey(value.trim().replace(/^\d+[.\s:-]+/, '').replace(/^(?:dr|prof|mr|mrs|ms)\.?\s+/i, ''))
          : nsOptionKey;
        const until = Date.now() + timeout;
        do {
          const options = await loc.locator('option').evaluateAll((elements) => elements.map((element) => ({
            value: (element as HTMLOptionElement).value,
            text: (element as HTMLOptionElement).text,
            disabled: (element as HTMLOptionElement).disabled,
          })));
          const valid = options.filter((option) => option.value && option.value !== '0' && !option.disabled &&
            !/^[\s-]*(?:select|choose)\b/i.test(option.text));
          for (const preferred of opts.preferredValues) {
            const key = normalize(preferred);
            if (!key || await loc.isDisabled()) continue;
            const matches = valid.filter((option) => normalize(option.text) === key ||
              option.value.trim().toLowerCase() === preferred.trim().toLowerCase() ||
              (opts.code && new RegExp(`^${key}\\b`, 'i').test(option.text.trim())));
            const value = matches.length === 1 ? matches[0]?.value : undefined;
            if (!value) continue;
            return await selectPortalOption(loc, value);
          }
          if (Date.now() >= until) break;
          await delay(120);
        } while (Date.now() < until);
        return false;
      }

      if (await loc.isDisabled()) return false;
      const requested = opts.preferredValues[0];
      if (!requested) return false;
      if (opts.date && meta.readOnly && meta.type !== 'date') {
        return await loc.evaluate((el, iso) => {
          type DatePicker = { hasClass(name: string): boolean; data(name: string): unknown; datepicker(method: string, value?: Date): Date | DatePicker; trigger(name: string): void };
          const jquery = (window as Window & { jQuery?: (element: Element) => DatePicker }).jQuery;
          const picker = jquery?.(el);
          if (!picker?.datepicker) return false;
          const parts = iso.split('-').map(Number);
          const requested = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
          if (picker.hasClass('hasDatepicker')) picker.datepicker('setDate', requested);
          else if (picker.data('datepicker')) picker.datepicker('update', requested);
          else return false;
          const selected = picker.datepicker('getDate');
          if (!(selected instanceof Date) || selected.getTime() !== requested.getTime()) return false;
          picker.trigger('change');
          return true;
        }, requested);
      }

      const val = opts.date && meta.type !== 'date' && !/^y/i.test(meta.format) ? toDmyDate(requested) : requested;
      await loc.fill(val);
      await loc.blur();
      return await loc.inputValue() === val;
    } catch {
      return false;
    }
  }

  const filledFields: string[] = [];
  const room = fields.venue ?? '';
  const academicBlock = fields.academicBlock ?? findNsAcademicBlock(room);
  const venueLabel = nsVenueTypes[fields.venueType as NsVenueType] ?? fields.venueType;
  const venueDetail = nsOptionKey(room) === nsOptionKey(venueLabel) ? '' : room;
  const workCategory = findNsWorkCategory(fields.workRelatedTo);
  const blockNames = academicBlock ? nsAcademicBlockNames(academicBlock) : [];
  const blockControl: NsControl = {
    key: 'academicBlock',
    labelPatterns: ['^(?:Select )?Academic Block$'],
    fallbackSelectors: ['select[name*="block" i]', 'select[id*="block" i]'],
    preferredValues: [...blockNames, ...blockNames.slice(1).map((alias) => `${alias} - ${academicBlock}`)],
    waitForOptions: true,
  };
  const venueControl: NsControl = {
    key: 'venue',
    labelPatterns: ['^(?:Select )?Venue$', '^(?:Select )?Room(?: Number)?$'],
    fallbackSelectors: [
      'select[name*="venue" i]:not([name*="type" i]):not([name*="block" i])',
      'select[id*="venue" i]:not([id*="type" i]):not([id*="block" i])',
      'input[name*="venue" i]:not([name*="type" i]):not([name*="block" i])', '#venue',
    ],
    preferredValues: [venueDetail],
    waitForOptions: true,
  };
  // VTOP can replace the date and details inputs after a dropdown change.
  const steps: NsControl[] = [
      {
        key: 'schools',
        labelPatterns: ['^Select Schools$'],
        fallbackSelectors: ['select[name*="school" i]', '#school'],
        preferredValues: [fields.school ?? ''],
        code: true,
      },
      {
        key: 'faculty',
        labelPatterns: ['^Select Faculty$', 'Faculty'],
        fallbackSelectors: ['select[name*="faculty" i]', 'input[name*="faculty" i]', '#faculty'],
        preferredValues: [fields.faculty],
        waitForOptions: true,
      },
      {
        key: 'venueType',
        labelPatterns: ['^Venue Type$'],
        fallbackSelectors: ['select[name*="venueType" i]', '#venueType', 'input[name*="venueType" i]'],
        preferredValues: [venueLabel],
      },
      blockControl,
      venueControl,
      {
        key: 'workRelatedTo',
        labelPatterns: ['^Work Related To$'],
        fallbackSelectors: ['select[name*="work" i]', 'input[name*="work" i]', '#workRelatedTo'],
        preferredValues: [workCategory ?? '', fields.workRelatedTo, ...(workCategory === 'Clubs and Chapters' ? ['Clubs/Chapters Work'] : [])],
      },
      {
        key: 'fromTime',
        labelPatterns: ['^Time From$', '^From Time$'],
        fallbackSelectors: ['select[name*="fromTime" i]', 'input[name*="fromTime" i]', '#fromTime'],
        preferredValues: to12HourVariants(fields.fromTime),
        waitForOptions: true,
      },
      {
        key: 'toTime',
        labelPatterns: ['^Time To$', '^To Time$'],
        fallbackSelectors: ['select[name*="toTime" i]', 'input[name*="toTime" i]', '#toTime'],
        preferredValues: to12HourVariants(fields.toTime),
        waitForOptions: true,
      },
      {
        key: 'fromDate',
        labelPatterns: ['^From Date$'],
        fallbackSelectors: ['input[name*="fromDate" i]', '#fromDate'],
        preferredValues: [fields.fromDate],
        date: true,
      },
      {
        key: 'toDate',
        labelPatterns: ['^To Date$'],
        fallbackSelectors: ['input[name*="toDate" i]', '#toDate'],
        preferredValues: [fields.toDate],
        date: true,
      },
      {
        key: 'briefDetail',
        labelPatterns: ['^Brief Details On Work$', 'Brief Detail'],
        fallbackSelectors: ['textarea[name*="detail" i]', 'input[name*="detail" i]', '#briefDetail', 'textarea'],
        preferredValues: [fields.briefDetail],
      },
    ];

  for (const step of steps) {
    if (step === venueControl && academicBlock && filledFields.includes('academicBlock') && findNsAcademicBlock(room) === academicBlock) {
      const number = room.match(/\d+[a-z]?$/i)?.[0];
      if (number) venueControl.preferredValues.push(number);
    }
    if (await fillLabeledControl(step)) filledFields.push(step.key);
  }

  const requiredFields = ['faculty', 'venueType', 'workRelatedTo', 'briefDetail', 'fromDate', 'toDate', 'fromTime', 'toTime'];
  if (fields.venueType === 'ACADEMIC' || fields.venueType === 'LAB' || venueDetail || await formControls(venueControl).count()) {
    requiredFields.push('venue');
  }
  if (await form.locator('select[name*="school" i]:visible, #school:visible').count()) requiredFields.push('schools');
  if (await formControls(blockControl).count()) requiredFields.push('academicBlock');
  const missing = requiredFields.filter((key) => !filledFields.includes(key));
  if (missing.length) {
    const names: Record<string, string> = { schools: 'school', academicBlock: 'academic block', venueType: 'venue type',
      workRelatedTo: 'work category', briefDetail: 'brief detail', fromDate: 'start date', toDate: 'end date',
      fromTime: 'start time', toTime: 'end time' };
    return { sent: false, filledFields, message: `Check these fields against VTOP: ${missing.map((key) => names[key] ?? key).join(', ')}.` };
  }
  if (await form.getAttribute('id') === 'LateHourRequestForm') {
    const expected = {
      lateHourFromDate: [fields.fromDate], lateHourToDate: [fields.toDate],
      fromTime: to12HourVariants(fields.fromTime), toTime: to12HourVariants(fields.toTime),
      details: [fields.briefDetail],
    };
    const retained = await form.evaluate((element, expected) => {
      const data = new FormData(element as HTMLFormElement);
      return Object.entries(expected).every(([name, values]) =>
        data.getAll(name).length === 1 && values.includes(String(data.get(name)).trim()));
    }, expected);
    if (!retained) return { sent: false, filledFields, message: 'VTOP changed the dates, times, or details while filling the form. The application was not sent.' };
  }
  if (fields.submit === false) return { sent: false, filledFields, message: 'The late-hour application fields matched VTOP.' };
  if (!await form.evaluate((element) => element instanceof HTMLFormElement && element.checkValidity())) {
    return { sent: false, filledFields, message: 'VTOP still requires a correction in the late-hour application.' };
  }
  return { ...(await submitNsPortalForm(page, form)), filledFields };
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
  if (input.requestId) {
    const prior = await prisma.formAutofillSubmission.findFirst({ where: { id: input.requestId, userId: user.id } });
    if (prior) {
      const data = prior.filledData as { result?: NsFillResult } | null;
      return data?.result ?? {
        ok: false, status: 'IN_PROGRESS', filledFields: [], durationMs: 0, submissionId: prior.id,
        message: 'This application already started. Check VTOP or your submission history before applying again.',
      };
    }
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
  const submission = await prisma.formAutofillSubmission.create({
    data: {
      id: input.requestId,
      templateId: template.id,
      userId: user.id,
      filledData,
      status: 'IN_PROGRESS',
    },
  });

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
    message = err instanceof Error ? stripAnsi(err.message) : 'Playwright form autofill failed.';
    if ((err instanceof AppError && err.statusCode === 401) || /Access Denied|expired|login required/i.test(message)) {
      sessionExpired = true;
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
