import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { decryptVtopSecret } from './vtop-crypto.js';
import { expiredVtopConnection } from './vtop-student-sync.js';
import { clearLiveVtopSession, getLiveVtopSession, type VtopCookie } from './vtop-live.service.js';

export type NsVenueType = 'ACADEMIC' | 'LAB' | 'AUDITORIUM' | 'LIBRARY' | 'OTHER';

export interface NsScannedFields {
  school?: string;
  faculty: string;
  venueType: NsVenueType;
  venue: string;
  workRelatedTo: string;
  briefDetail: string;
  fromDate: string;
  toDate: string;
  fromTime: string;
  toTime: string;
  rawText: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  scannerEngine: 'GEMINI_VISION' | 'TESSERACT_OCR';
}

export interface NsFillInput {
  school?: string;
  faculty: string;
  venueType: NsVenueType;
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
  status: 'SUBMITTED' | 'DRAFT' | 'FAILED';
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
    submitted: boolean;
    filledFields: string[];
    message: string;
    portalMessage?: string;
  }>;
}

const DEFAULT_NS_FORM_URL = 'https://vtop.vit.ac.in/vtop/content';

function assertSafeTargetUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && isLoopback && parsed.protocol === 'http:')) {
    throw Errors.badRequest('Target form URL must use HTTPS.');
  }
  if (
    /^169\.254\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '0.0.0.0' ||
    (process.env.NODE_ENV === 'production' && isLoopback)
  ) {
    throw Errors.badRequest('Target form URL cannot point to internal or metadata addresses.');
  }
  return parsed;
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

function to24HourTime(hourRaw: string, minRaw: string | undefined, ampmRaw: string | undefined): string {
  let hour = Number(hourRaw);
  const minute = Number(minRaw ?? '0');
  const ampm = ampmRaw?.toLowerCase();
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;
  if (hour > 23) hour = 23;
  if (minute > 59) return `${pad2(hour)}:00`;
  return `${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Deterministically extracts VIT NS / Late-Hour permission form fields from scanned OCR text.
 */
export function parseNsNoticeText(rawText: string): NsScannedFields {
  const cleaned = rawText.replace(/\r/g, '').trim();
  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // 0. School
  let school = '';
  for (const line of lines) {
    const labeled = line.match(/^(?:school|schools)\s*[:-]\s*(.+)$/i);
    if (labeled?.[1]) {
      school = labeled[1].trim().slice(0, 60);
      break;
    }
  }

  // 1. Faculty / Coordinator / Mentor
  let faculty = '';
  for (const line of lines) {
    const labeled = line.match(
      /(?:faculty|coordinator|advisor|mentor|incharge|in-charge|approved by|permitted by)\s*[:-]\s*(.+)$/i
    );
    if (labeled?.[1]) {
      faculty = labeled[1].trim().slice(0, 80);
      break;
    }
  }
  if (!faculty) {
    const titled = cleaned.match(/\b(?:Dr|Prof|Mr|Ms|Mrs)\.?\s+[A-Z][a-zA-Z.]+(?:\s+[A-Z][a-zA-Z.]+){0,3}/);
    if (titled) faculty = titled[0].trim();
  }

  // 2. Venue & Venue Type
  let venue = '';
  for (const line of lines) {
    const labeled = line.match(/(?:venue|location|room|hall|block)\s*[:-]\s*(.+)$/i);
    if (labeled?.[1]) {
      venue = labeled[1].trim().slice(0, 80);
      break;
    }
  }
  if (!venue) {
    const roomMatch = cleaned.match(
      /\b(?:SJT|PRP|TT|SMV|CDMM|GDN|MB|CBMR)[-\s]?\d{2,4}[A-Z]?\b|\b(?:Anna|CS|Ambedkar|Sarojini|Homi\s+Bhabha)\s+(?:Auditorium|Hall)\b/i
    );
    if (roomMatch) venue = roomMatch[0].trim();
  }

  const venueSearch = `${venue} ${cleaned}`.toLowerCase();
  let venueType: NsVenueType = 'ACADEMIC';
  if (/\blab\b|laboratory|makerspace/i.test(venueSearch)) venueType = 'LAB';
  else if (/auditorium|seminar hall|cs hall|anna/i.test(venueSearch)) venueType = 'AUDITORIUM';
  else if (/library|periyar/i.test(venueSearch)) venueType = 'LIBRARY';
  else if (!/\b(sjt|prp|tt|smv|cdmm|gdn|mb|cbmr|academic)\b/i.test(venueSearch) && venue) {
    venueType = 'OTHER';
  }

  // 3. Work Related To / Event / Club
  let workRelatedTo = '';
  for (const line of lines) {
    const labeled = line.match(
      /(?:event|club|chapter|work\s*related\s*to|purpose|subject|hackathon|workshop)\s*[:-]\s*(.+)$/i
    );
    if (labeled?.[1]) {
      workRelatedTo = labeled[1].trim().slice(0, 90);
      break;
    }
  }
  if (!workRelatedTo) {
    const clubMatch = cleaned.match(
      /\b(?:IEEE(?:\s+CS)?|ACM|CSI|GDG|DSC|CodeChef|Hackathon|Internal\s+Hack|Robotics|Cultural|Club|Chapter)[^,\n]{0,40}/i
    );
    if (clubMatch) {
      workRelatedTo = clubMatch[0].trim();
    } else if (lines[0]) {
      workRelatedTo = lines[0].slice(0, 80);
    }
  }

  // 4. Dates (extract all dates cleanly)
  const dateCandidates: string[] = [];
  const dateRegex =
    /\b(?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+[,\s]+20\d{2}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?[,\s]+20\d{2})\b/gi;
  for (const m of cleaned.matchAll(dateRegex)) {
    const norm = normalizeDateMatch(m[0]);
    if (norm && !dateCandidates.includes(norm)) dateCandidates.push(norm);
  }
  const todayIso = new Date().toISOString().slice(0, 10);
  const fromDate = dateCandidates[0] ?? todayIso;
  const toDate = dateCandidates[1] ?? fromDate;

  // 5. Times
  const times: string[] = [];
  const timeRegex = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/gi;
  for (const m of cleaned.matchAll(timeRegex)) {
    if (m[1]) {
      times.push(to24HourTime(m[1], m[2], m[3]));
    } else if (m[4]) {
      times.push(`${pad2(Number(m[4]))}:${m[5]}`);
    }
  }
  const fromTime = times[0] ?? '20:00';
  const toTime = times[1] ?? '23:30';

  // 6. Brief Detail
  let briefDetail = '';
  for (const line of lines) {
    const labeled = line.match(/(?:brief(?:\s+details?)?|detail|details|description|remarks|reason|note)\s*[:-]\s*(.+)$/i);
    if (labeled?.[1]) {
      briefDetail = labeled[1].trim();
      break;
    }
  }
  if (!briefDetail) {
    briefDetail = lines.slice(0, 3).join(' — ').slice(0, 220);
  }

  const hits = [faculty, venue, workRelatedTo, dateCandidates.length > 0 ? 'd' : '', times.length > 0 ? 't' : ''].filter(
    Boolean
  ).length;
  const confidence: 'HIGH' | 'MEDIUM' | 'LOW' =
    hits >= 4 ? 'HIGH' : hits >= 2 ? 'MEDIUM' : 'LOW';

  return {
    school: school || undefined,
    faculty: faculty || 'Faculty Coordinator',
    venueType,
    venue: venue || 'SJT / Academic Block',
    workRelatedTo: workRelatedTo || 'Late Hour Campus Activity',
    briefDetail: briefDetail || 'Late hour permission requested via scanned notice.',
    fromDate,
    toDate,
    fromTime,
    toTime,
    rawText: cleaned,
    confidence,
    scannerEngine: 'TESSERACT_OCR',
  };
}

let cachedTesseractWorker: Promise<{ recognize: (img: Buffer) => Promise<{ data: { text: string } }> }> | null =
  null;

async function getWarmTesseractWorker() {
  if (!cachedTesseractWorker) {
    cachedTesseractWorker = (async () => {
      const { createWorker } = await import('tesseract.js');
      return await createWorker('eng');
    })().catch((err) => {
      cachedTesseractWorker = null;
      throw err;
    });
  }
  return cachedTesseractWorker;
}

/**
 * Scans an uploaded notice/poster image (base64 data URL) using Gemini Vision (when key configured)
 * or warm local Tesseract OCR, returning editable preview fields for the NS Late-Hour form.
 */
export async function scanNsNoticeImage(imageDataUrl: string): Promise<NsScannedFields> {
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw Errors.badRequest('Invalid image payload. Please upload a PNG, JPG, or WebP image.');
  }
  const mimeType = match[1]!;
  const base64Data = match[2]!;
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > 8 * 1024 * 1024) {
    throw Errors.badRequest('Image must be non-empty and under 8 MB.');
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'Extract VIT Late Hour / NS permission details from this image. Return strict JSON with keys: faculty, venueType (one of ACADEMIC, LAB, AUDITORIUM, LIBRARY, OTHER), venue, workRelatedTo, briefDetail, fromDate (YYYY-MM-DD), toDate (YYYY-MM-DD), fromTime (HH:MM 24h), toTime (HH:MM 24h), rawText.',
                  },
                  { inlineData: { mimeType, data: base64Data } },
                ],
              },
            ],
            generationConfig: { responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(10000),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsedJson = JSON.parse(text) as Partial<NsScannedFields>;
          const fallback = parseNsNoticeText(parsedJson.rawText ?? '');
          return {
            ...fallback,
            ...parsedJson,
            venueType: (['ACADEMIC', 'LAB', 'AUDITORIUM', 'LIBRARY', 'OTHER'].includes(
              String(parsedJson.venueType)
            )
              ? parsedJson.venueType
              : fallback.venueType) as NsVenueType,
            confidence: 'HIGH',
            scannerEngine: 'GEMINI_VISION',
          };
        }
      }
    } catch {
      // Fall through cleanly to local Tesseract OCR
    }
  }

  const worker = await getWarmTesseractWorker();
  const result = await worker.recognize(buffer);
  return parseNsNoticeText(result.data.text || '');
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
            args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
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

export const defaultNsAdapter: NsAutofillAdapter = {
  async executeBrowserFill({ targetUrl, cookies, fields, user }) {
    const parsedTarget = assertSafeTargetUrl(targetUrl);
    const isVtopShell = parsedTarget.hostname.includes('vtop.vit.ac.in');

    let contextToClose: BrowserContext | null = null;
    let sessionPage: Page | null = null;

    if (isVtopShell) {
      const liveSession = getLiveVtopSession(user.id);
      if (liveSession) {
        try {
          const liveUrl = liveSession.page.url();
          const liveHtml = await liveSession.page.content();
          if (
            liveUrl.includes('vtop.vit.ac.in') &&
            !liveUrl.includes('/vtop/login') &&
            !/vtopLoginForm|session\/expired|Access Denied|under Construction/i.test(liveHtml)
          ) {
            sessionPage = liveSession.page;
            sessionPage.setDefaultTimeout(12000);
          } else {
            clearLiveVtopSession(user.id);
          }
        } catch {
          clearLiveVtopSession(user.id);
        }
      }
    }

    try {
      if (!sessionPage) {
        const browser = await getWarmBrowser();
        const context = await browser.newContext({
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        });
        contextToClose = context;

        if (cookies.length > 0) {
          await context.addCookies(
            cookies.map((c) => ({
              name: c.name,
              value: c.value,
              domain: c.domain || parsedTarget.hostname,
              path: c.path || '/',
              ...(typeof c.httpOnly === 'boolean' ? { httpOnly: c.httpOnly } : {}),
              ...(typeof c.secure === 'boolean' ? { secure: c.secure } : {}),
              ...(c.sameSite ? { sameSite: c.sameSite } : {}),
            }))
          );
        }

        sessionPage = await context.newPage();
        sessionPage.setDefaultTimeout(12000);

        if (isVtopShell) {
          await sessionPage.route('**/*', (route) => {
            const type = route.request().resourceType();
            if (type === 'image' || type === 'media' || type === 'font') {
              return route.abort();
            }
            return route.continue();
          });
        }

        try {
          await sessionPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        } catch (navErr: unknown) {
          const partialHtml = await sessionPage.content().catch(() => '');
          if (!partialHtml || partialHtml.length < 200) {
            const reason = navErr instanceof Error ? stripAnsi(navErr.message) : 'Navigation timed out.';
            throw Errors.serviceUnavailable(
              `Could not load VTOP (${reason}). Check your internet/VPN connection to vtop.vit.ac.in and retry.`
            );
          }
        }
      }

      const page: Page = sessionPage;

      const currentUrl = page.url();
      const html = await page.content();
      if (/vtopLoginForm|session\/expired/i.test(html) || currentUrl.includes('/vtop/login')) {
        throw Errors.unauthorized(
          'VTOP session expired or login required. Reconnect VTOP in Alerts & Account first.'
        );
      }

      if (isVtopShell) {
        if (/Access Denied|under Construction/i.test(html)) {
          throw Errors.unauthorized(
            'Your saved VTOP session was invalidated or expired (VTOP returned Access Denied). Note: signing into VTOP in another browser tab invalidates the saved session. Reconnect VTOP Student Portal in Alerts & Account and retry immediately.'
          );
        }

        // Step 1: Open Services menu -> Step 2: Click Late Hour Request -> Step 3: Click Request Permission
        const lateHourLink = page
          .locator('a[data-url*="lateHour" i], a:has-text("Late Hour Request"), button:has-text("Late Hour Request")')
          .first();
        if (!(await lateHourLink.isVisible().catch(() => false))) {
          const servicesMenu = page
            .locator('nav a:has-text("Services"), .navbar a:has-text("Services"), a:has-text("Services"), button:has-text("Services")')
            .first();
          if ((await servicesMenu.count()) > 0) {
            await servicesMenu.hover().catch(() => undefined);
            await servicesMenu.click({ timeout: 3500 }).catch(() => undefined);
            await page.waitForTimeout(450);
          }
        }
        if ((await lateHourLink.count()) > 0) {
          if (await lateHourLink.isVisible().catch(() => false)) {
            await lateHourLink.click({ timeout: 4000 }).catch(() => undefined);
          } else {
            await lateHourLink.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
          }
          await page
            .waitForSelector('button:has-text("Request Permission"), a:has-text("Request Permission")', {
              timeout: 4500,
            })
            .catch(() => undefined);
        }
        const reqPermBtn = page
          .locator('button:has-text("Request Permission"), a:has-text("Request Permission")')
          .first();
        if ((await reqPermBtn.count()) > 0) {
          await reqPermBtn.click({ timeout: 4000 }).catch(() => undefined);
          await page
            .waitForSelector('button:has-text("Submit Request"), textarea, select', { timeout: 4000 })
            .catch(() => undefined);
        }
      }

      async function extractVisibleVtopMessage(): Promise<string | undefined> {
        const msg = await page
          .evaluate(() => {
            const selectors = [
              '.alert-danger',
              '.alert-success',
              '.alert-warning',
              '.text-danger',
              '.text-success',
              '#errorMessage',
              '#successMessage',
              '[style*="color: red" i]',
              '[style*="color:brown" i]',
              '[style*="color:#" i]',
            ];
            const found: string[] = [];
            for (const sel of selectors) {
              for (const el of Array.from(document.querySelectorAll(sel))) {
                const style = window.getComputedStyle(el);
                if (style.display === 'none' || style.visibility === 'hidden') continue;
                const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                if (txt.length >= 4 && txt.length <= 260 && !found.includes(txt)) {
                  found.push(txt);
                }
              }
            }
            return found.join(' | ');
          })
          .catch(() => '');
        return msg || undefined;
      }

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
          `${String(h12).padStart(2, '0')}:${m}`,
        ];
      }

      function toDmyDate(iso: string): string {
        const [y, m, d] = iso.split('-');
        return y && m && d ? `${d}-${m}-${y}` : iso;
      }

      async function findControlByLabel(labelPatterns: string[]) {
        const idx = await page
          .evaluate((patterns) => {
            const labels = Array.from(document.querySelectorAll('label, span, td, th, div'));
            for (const pat of patterns) {
              const rx = new RegExp(pat, 'i');
              for (const lbl of labels) {
                const text = (lbl.textContent ?? '').replace(/\s+/g, ' ').trim();
                if (!text || text.length > 50 || !rx.test(text)) continue;
                const parent = lbl.closest('div, td, tr, form') ?? lbl.parentElement;
                const ctrl = parent?.querySelector('select, input, textarea') as HTMLElement | null;
                if (ctrl) {
                  const all = Array.from(document.querySelectorAll('select, input, textarea'));
                  return all.indexOf(ctrl);
                }
              }
            }
            return -1;
          }, labelPatterns)
          .catch(() => -1);
        return idx >= 0 ? page.locator('select, input, textarea').nth(idx) : null;
      }

      async function fillLabeledControl(opts: {
        key: string;
        labelPatterns: string[];
        fallbackSelectors: string[];
        preferredValues: string[];
        fallbackFirstOption?: boolean;
        waitAfterMs?: number;
      }): Promise<boolean> {
        let loc = await findControlByLabel(opts.labelPatterns);
        if (!loc || (await loc.count()) === 0) {
          const fallback = page.locator(opts.fallbackSelectors.join(', ')).first();
          if ((await fallback.count()) === 0) return false;
          loc = fallback;
        }

        try {
          const meta = await loc.evaluate((el) => ({
            tag: el.tagName.toLowerCase(),
            type: (el as HTMLInputElement).type?.toLowerCase() ?? '',
            disabled: (el as HTMLInputElement).disabled,
          }));
          if (meta.disabled) return false;

          if (meta.tag === 'select') {
            const chosenValue = await loc.evaluate(
              (el, { prefs, fallbackFirst }) => {
                const sel = el as HTMLSelectElement;
                const options = Array.from(sel.options).filter(
                  (o) => o.value && !/^-?select-?$/i.test(o.text.trim()) && o.value !== '0'
                );
                if (!options.length) return null;
                for (const p of prefs) {
                  const needle = p.trim().toLowerCase();
                  if (!needle) continue;
                  const exact = options.find(
                    (o) => o.value.toLowerCase() === needle || o.text.trim().toLowerCase() === needle
                  );
                  if (exact) return exact.value;
                  const partial = options.find(
                    (o) =>
                      o.text.toLowerCase().includes(needle) ||
                      needle.split(/[\s-]+/).some((tok) => tok.length >= 2 && o.text.toLowerCase().includes(tok))
                  );
                  if (partial) return partial.value;
                }
                return fallbackFirst ? options[0]!.value : null;
              },
              { prefs: opts.preferredValues, fallbackFirst: Boolean(opts.fallbackFirstOption) }
            );
            if (!chosenValue) return false;
            await loc.selectOption(chosenValue);
            if (opts.waitAfterMs) await page.waitForTimeout(opts.waitAfterMs);
            return true;
          }

          const val =
            meta.type === 'text' && /^\d{4}-\d{2}-\d{2}$/.test(opts.preferredValues[0] ?? '')
              ? toDmyDate(opts.preferredValues[0]!)
              : opts.preferredValues[0] ?? '';
          if (!val) return false;
          await loc.fill(val);
          return true;
        } catch {
          return false;
        }
      }

      const filledFields: string[] = [];
      const blockToken = (fields.venue ?? '').match(/\b(SJT|PRP|TT|SMV|CDMM|GDN|MB|CBMR)\b/i)?.[1] ?? fields.venue ?? '';

      const steps: Array<{
        key: string;
        labelPatterns: string[];
        fallbackSelectors: string[];
        preferredValues: string[];
        fallbackFirstOption?: boolean;
        waitAfterMs?: number;
      }> = [
          {
            key: 'schools',
            labelPatterns: ['^Select Schools$'],
            fallbackSelectors: ['select[name*="school" i]', '#school'],
            preferredValues: [fields.school ?? '', 'SCOPE', 'SENSE', 'SAS'],
            fallbackFirstOption: true,
            waitAfterMs: 350,
          },
          {
            key: 'faculty',
            labelPatterns: ['^Select Faculty$', 'Faculty'],
            fallbackSelectors: ['select[name*="faculty" i]', 'input[name*="faculty" i]', '#faculty'],
            preferredValues: [fields.faculty],
            fallbackFirstOption: isVtopShell,
            waitAfterMs: 200,
          },
          {
            key: 'venueType',
            labelPatterns: ['^Venue Type$'],
            fallbackSelectors: ['select[name*="venueType" i]', '#venueType', 'input[name*="venueType" i]'],
            preferredValues: [fields.venueType, fields.venueType.toLowerCase(), 'Academic'],
            fallbackFirstOption: isVtopShell,
            waitAfterMs: 350,
          },
          {
            key: 'academicBlock',
            labelPatterns: ['^Select Academic Block$'],
            fallbackSelectors: ['select[name*="block" i]', '#block'],
            preferredValues: [blockToken, fields.venue ?? ''],
            fallbackFirstOption: isVtopShell,
            waitAfterMs: 350,
          },
          {
            key: 'venue',
            labelPatterns: ['^Select Venue$', '^Venue$'],
            fallbackSelectors: ['select[name*="venue" i]:not([name*="Type" i])', 'input[name*="venue" i]:not([name*="Type" i])', '#venue'],
            preferredValues: [fields.venue ?? ''],
            fallbackFirstOption: isVtopShell,
          },
          {
            key: 'workRelatedTo',
            labelPatterns: ['^Work Related To$'],
            fallbackSelectors: ['select[name*="work" i]', 'input[name*="work" i]', '#workRelatedTo'],
            preferredValues: [fields.workRelatedTo, 'Club', 'Event', 'Chapter', 'Project'],
            fallbackFirstOption: isVtopShell,
          },
          {
            key: 'briefDetail',
            labelPatterns: ['^Brief Details On Work$', 'Brief Detail'],
            fallbackSelectors: ['textarea[name*="detail" i]', 'input[name*="detail" i]', '#briefDetail', 'textarea'],
            preferredValues: [fields.briefDetail],
          },
          {
            key: 'fromDate',
            labelPatterns: ['^From Date$'],
            fallbackSelectors: ['input[name*="fromDate" i]', '#fromDate'],
            preferredValues: [fields.fromDate],
          },
          {
            key: 'fromTime',
            labelPatterns: ['^Time From$', '^From Time$'],
            fallbackSelectors: ['select[name*="fromTime" i]', 'input[name*="fromTime" i]', '#fromTime'],
            preferredValues: to12HourVariants(fields.fromTime),
            fallbackFirstOption: isVtopShell,
          },
          {
            key: 'toDate',
            labelPatterns: ['^To Date$'],
            fallbackSelectors: ['input[name*="toDate" i]', '#toDate'],
            preferredValues: [fields.toDate],
          },
          {
            key: 'toTime',
            labelPatterns: ['^Time To$', '^To Time$'],
            fallbackSelectors: ['select[name*="toTime" i]', 'input[name*="toTime" i]', '#toTime'],
            preferredValues: to12HourVariants(fields.toTime),
            fallbackFirstOption: isVtopShell,
          },
        ];

      for (const step of steps) {
        if (await fillLabeledControl(step)) {
          filledFields.push(step.key);
        }
      }

      if (fields.submit !== false && filledFields.length > 0) {
        const submitBtn = page
          .locator(
            'button:has-text("Submit Request"), input[value*="Submit Request" i], button[type="submit"], input[type="submit"], button:has-text("Apply")'
          )
          .first();
        if ((await submitBtn.count()) > 0) {
          await submitBtn.click({ timeout: 3000 }).catch(() => undefined);
          await page.waitForTimeout(600);
        }
      }

      const portalMessage = await extractVisibleVtopMessage();

      return {
        submitted: fields.submit !== false && filledFields.length > 0,
        filledFields,
        portalMessage,
        message:
          filledFields.length > 0
            ? `Playwright filled ${filledFields.length} field(s) cleanly.`
            : portalMessage
              ? `VTOP says: ${portalMessage}`
              : 'Target page loaded, but no matching NS form inputs were detected.',
      };
    } finally {
      if (contextToClose) {
        await contextToClose.close().catch(() => undefined);
      }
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

  let cookies: VtopCookie[] = [];
  if (user.vtopCookiesEncrypted) {
    try {
      const parsed = JSON.parse(decryptVtopSecret(user.vtopCookiesEncrypted)) as {
        cookies?: VtopCookie[];
      };
      cookies = parsed.cookies ?? [];
    } catch {
      cookies = [];
    }
  }

  const targetUrl = input.targetUrl?.trim() || DEFAULT_NS_FORM_URL;
  let status: 'SUBMITTED' | 'DRAFT' | 'FAILED' = 'FAILED';
  let filledFields: string[] = [];
  let message = '';
  let portalMessage: string | undefined;
  let sessionExpired = false;
  let ok = false;

  try {
    const hasLiveSession = Boolean(getLiveVtopSession(user.id));
    if (
      activeNsAdapter === defaultNsAdapter &&
      targetUrl === DEFAULT_NS_FORM_URL &&
      ((cookies.length === 0 && !hasLiveSession) || (user.vtopPortal && user.vtopPortal !== 'VTOP'))
    ) {
      throw Errors.unauthorized(
        'VTOP Student Portal session is not connected (current cookies are missing or belong to Events Portal). Connect VTOP Student Portal in Alerts & Account first.'
      );
    }
    const result = await activeNsAdapter.executeBrowserFill({
      targetUrl,
      cookies,
      fields: input,
      user,
    });
    filledFields = result.filledFields;
    portalMessage = result.portalMessage;
    ok = filledFields.length > 0;
    status = ok ? (result.submitted ? 'SUBMITTED' : 'DRAFT') : 'FAILED';
    message = result.message;
  } catch (err: unknown) {
    status = 'FAILED';
    ok = false;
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

  const durationMs = Date.now() - startedAt;

  const submission = await prisma.formAutofillSubmission.create({
    data: {
      templateId: template.id,
      userId: user.id,
      filledData: {
        ...input,
        regNo: user.regNo,
        fullName: user.fullName,
        filledFields,
        portalMessage,
        durationMs,
        targetUrl,
      } as object,
      status,
    },
  });

  await dispatchNotification({
    userId: user.id,
    module: 'INTEGRATION',
    eventType: ok ? 'NS_AUTOFILL_SUCCESS' : 'NS_AUTOFILL_FAILED',
    title: ok ? 'NS Form Autofill Completed' : 'NS Form Autofill Failed',
    body: ok
      ? `Filled ${filledFields.length} field(s) for "${input.workRelatedTo}" in ${durationMs}ms (${status}).${portalMessage ? ` VTOP: ${portalMessage}` : ''}`
      : `Could not complete NS form autofill for "${input.workRelatedTo}": ${portalMessage ? `${message} (${portalMessage})` : message}`,
    payload: {
      submissionId: submission.id,
      status,
      durationMs,
      filledFields,
      portalMessage,
    },
  });

  return {
    ok,
    status,
    message,
    portalMessage,
    ...(sessionExpired ? { sessionExpired: true } : {}),
    durationMs,
    filledFields,
    submissionId: submission.id,
  };
}
