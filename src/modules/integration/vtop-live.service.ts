import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { CampusEvent, UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { assertVtopEncryptionReady, decryptVtopSecret, encryptVtopSecret } from './vtop-crypto.js';
import { parseVtopEventsHtml, type ParsedVtopEvent } from './vtop-events-parser.js';
import { captureVtopAcademicCalendar } from './vtop-academic-calendar.js';
import type { AcademicCalendarResult } from '../../../shared/academic-calendar.js';
import {
  captureVtopStudentData, expectedVtopRegistration, expiredVtopConnection, markVtopEventRegistered, readVtopConnection,
  registerVtopEventWithPage, saveVtopConnection, updateVtopFeeds, vtopStudentDashboard,
  type TimetableSnapshot, type VtopStudentCapture,
} from './vtop-student-sync.js';

export type VtopPortalKind = 'VTOP' | 'EVENTS_PORTAL';

export interface VtopCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface VtopConnectInput {
  username: string;
  password: string;
  saveCredentials?: boolean;
  portal?: VtopPortalKind;
  challengeId?: string;
  captcha?: string;
}

export interface VtopConnectResult {
  status: 'CONNECTED' | 'CAPTCHA_REQUIRED';
  portal: VtopPortalKind;
  challengeId?: string;
  captchaDataUrl?: string;
  savedCredentials: boolean;
  syncedEventsCount: number;
  syncedTimetableSlots?: number | null;
  timetableSkipped?: boolean;
  events: Array<{
    id: string;
    title: string;
    venue: string;
    startsAt: Date;
    externalSource: string | null;
  }>;
  message: string;
}

interface PendingChallenge {
  userId: string;
  portal: VtopPortalKind;
  username: string;
  password: string;
  saveCredentials: boolean;
  cookies: VtopCookie[];
  csrfToken: string;
  playwrightSessionKey?: string;
  createdAt: number;
}

interface PlaywrightSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  createdAt: number;
}

export interface LiveVtopSession {
  browser: Browser;
  context: BrowserContext;
  createdAt: number;
}

const pendingChallenges = new Map<string, PendingChallenge>();
const playwrightSessions = new Map<string, PlaywrightSession>();
const liveVtopSessions = new Map<string, LiveVtopSession>();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const LIVE_SESSION_TTL_MS = 5 * 60 * 1000;

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [id, ch] of pendingChallenges.entries()) {
    if (now - ch.createdAt > CHALLENGE_TTL_MS) {
      if (ch.playwrightSessionKey) {
        const ps = playwrightSessions.get(ch.playwrightSessionKey);
        playwrightSessions.delete(ch.playwrightSessionKey);
        if (ps) void ps.context.close().catch(() => undefined);
      }
      pendingChallenges.delete(id);
    }
  }
  for (const [key, ps] of playwrightSessions.entries()) {
    if (now - ps.createdAt > CHALLENGE_TTL_MS) {
      playwrightSessions.delete(key);
      void ps.context.close().catch(() => undefined);
    }
  }
  for (const [userId, ls] of liveVtopSessions.entries()) {
    let contextClosed = false;
    try {
      ls.context.pages();
    } catch {
      contextClosed = true;
    }
    if (now - ls.createdAt > LIVE_SESSION_TTL_MS || !ls.browser.isConnected() || contextClosed) {
      liveVtopSessions.delete(userId);
      void ls.context.close().catch(() => undefined);
    }
  }
}

export function getLiveVtopSession(userId: string): LiveVtopSession | null {
  pruneExpiredChallenges();
  const session = liveVtopSessions.get(userId);
  if (!session) return null;
  if (!session.browser.isConnected()) {
    liveVtopSessions.delete(userId);
    void session.context.close().catch(() => undefined);
    return null;
  }
  session.createdAt = Date.now();
  return session;
}

export function clearLiveVtopSession(userId: string): void {
  const session = liveVtopSessions.get(userId);
  if (session) {
    liveVtopSessions.delete(userId);
    void session.context.close().catch(() => undefined);
  }
}

export function clearPendingVtopChallenges(userId: string): void {
  for (const [id, challenge] of pendingChallenges) {
    if (challenge.userId !== userId) continue;
    pendingChallenges.delete(id);
    const key = challenge.playwrightSessionKey;
    if (!key) continue;
    const session = playwrightSessions.get(key);
    playwrightSessions.delete(key);
    if (session) void session.context.close().catch(() => undefined);
  }
}

function promotePlaywrightSessionToUser(userId: string, sessionKey?: string): void {
  if (!sessionKey) return;
  const ps = playwrightSessions.get(sessionKey);
  if (!ps) return;
  playwrightSessions.delete(sessionKey);
  // Drop the rendered VTOP page DOM immediately while keeping lightweight context cookies.
  void ps.page.close().catch(() => undefined);
  clearLiveVtopSession(userId);
  liveVtopSessions.set(userId, {
    browser: ps.browser,
    context: ps.context,
    createdAt: Date.now(),
  });
}

function cookiesToHeader(cookies: VtopCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

function mergeSetCookies(existing: VtopCookie[], setCookieHeaders: string[]): VtopCookie[] {
  const map = new Map<string, VtopCookie>();
  for (const c of existing) map.set(c.name, c);
  for (const raw of setCookieHeaders) {
    const first = raw.split(';')[0]?.trim();
    if (!first) continue;
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();
    map.set(name, { name, value });
  }
  return Array.from(map.values());
}

const VTOP_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchWithCookieJar(
  url: string,
  init: RequestInit & { cookies: VtopCookie[]; referer?: string; origin?: string }
): Promise<{ status: number; url: string; html: string; cookies: VtopCookie[] }> {
  let jar = [...init.cookies];
  let currentUrl = url;
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;

  for (let hop = 0; hop < 6; hop += 1) {
    const headers: Record<string, string> = {
      'User-Agent': VTOP_BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(init.origin ? { Origin: init.origin } : {}),
      ...(init.referer ? { Referer: init.referer } : {}),
      ...(init.headers as Record<string, string> | undefined),
      Cookie: cookiesToHeader(jar),
    };

    const res = await fetch(currentUrl, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal: init.signal ?? AbortSignal.timeout(12000),
    });

    jar = mergeSetCookies(jar, res.headers.getSetCookie?.() ?? []);
    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      currentUrl = new URL(location, currentUrl).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }

    const html = await res.text();
    return { status: res.status, url: currentUrl, html, cookies: jar };
  }

  throw Errors.serviceUnavailable('VTOP portal exceeded redirect limit.');
}

function extractVtopLoginError(html: string): string | null {
  const $ = cheerio.load(html);
  const candidates = [
    '.alert-danger',
    '#vtopLoginForm .text-danger',
    'p.text-danger',
    'span.text-danger',
    'strong.text-danger',
    '#errorMessage',
  ];
  for (const sel of candidates) {
    const text = $(sel).first().text().replace(/\s+/g, ' ').trim();
    if (text && text.length > 2 && text.length < 220) {
      return text;
    }
  }
  return null;
}

let sharedBrowserPromise: Promise<Browser> | null = null;

/**
 * Returns a single shared headless Playwright browser to avoid spawning and holding
 * separate ~200 MB Chromium processes across concurrent or repeated VTOP syncs.
 */
export async function getWarmBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = (async () => {
      const { chromium } = await import('playwright-core');
      const localChannels = process.platform === 'win32' ? ['msedge', 'chrome'] : [];
      for (const channel of [undefined, ...localChannels]) {
        try {
          const browser = await chromium.launch({
            headless: true,
            channel,
            timeout: 8_000,
          });
          browser.on('disconnected', () => {
            sharedBrowserPromise = null;
          });
          return browser;
        } catch {
          // Try next installed browser channel
        }
      }
      console.error('No Chromium browser could start for VTOP. Check the server browser installation.');
      throw Errors.serviceUnavailable('The VTOP browser is temporarily unavailable. Please try again later.');
    })().catch((err) => {
      sharedBrowserPromise = null;
      throw err;
    });
  }
  return sharedBrowserPromise;
}

export function startVtopSessionCleanup(): () => Promise<void> {
  const timer = setInterval(pruneExpiredChallenges, 30_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    const browser = sharedBrowserPromise;
    sharedBrowserPromise = null;
    pendingChallenges.clear();
    playwrightSessions.clear();
    liveVtopSessions.clear();
    if (browser) await browser.then(instance => instance.close()).catch(() => undefined);
  };
}

const blockedCaptureResourceTypes = new Set(['image', 'font', 'media']);

async function enableFastCaptureRouting(page: Page): Promise<void> {
  await page.route((url) => Boolean(url), (route) => {
    const reqUrl = route.request().url();
    if (
      blockedCaptureResourceTypes.has(route.request().resourceType()) &&
      !reqUrl.startsWith('data:') &&
      !/captcha/i.test(reqUrl)
    ) {
      return route.abort();
    }
    return route.continue();
  });
}

async function authenticateWithPlaywright(
  username: string,
  password: string
): Promise<{
  cookies: VtopCookie[];
  csrfToken: string;
  contentHtml: string;
  captchaDataUrl?: string;
  playwrightSessionKey?: string;
}> {
  const browser = await getWarmBrowser();
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  let keepAlive = false;
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await enableFastCaptureRouting(page);

    await page.goto('https://vtop.vit.ac.in/vtop/open/page', { waitUntil: 'domcontentloaded' });

    // Click Student Login button to enter /vtop/login
    const stdBtn = page.locator('#stdForm button[type="submit"], form[action*="prelogin/setup"] button[type="submit"]').first();
    if (await stdBtn.count()) {
      await Promise.all([
        page.waitForLoadState('domcontentloaded'),
        stdBtn.click(),
      ]);
    }

    await page.waitForSelector('#username, input[name="username"]', { timeout: 12000 });
    await page.fill('#username, input[name="username"]', username.trim().toUpperCase());
    await page.fill('#password, input[name="password"]', password);

    // Check if built-in image captcha is visible
    const captchaInput = page.locator('#captchaStr, input[name="captchaStr"]');
    const captchaImg = page.locator('#captchaBlock img, img[src*="captcha"]').first();
    if ((await captchaInput.count()) > 0 && (await captchaInput.isVisible()) && (await captchaImg.count()) > 0) {
      const src = await captchaImg.getAttribute('src');
      const cookies = (await context.cookies()).map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
      }));
      const csrf =
        (await page.locator('input[name="_csrf"]').first().getAttribute('value').catch(() => null)) ??
        '';
      const playwrightSessionKey = randomUUID();
      playwrightSessions.set(playwrightSessionKey, {
        browser,
        context,
        page,
        createdAt: Date.now(),
      });
      keepAlive = true;
      return {
        cookies,
        csrfToken: csrf,
        contentHtml: '',
        captchaDataUrl: src ?? undefined,
        playwrightSessionKey,
      };
    }

    // Trigger invisible reCAPTCHA / form submit
    const submitBtn = page
      .locator(
        '#vtopLoginForm button[onclick*="callBuiltValidation"], #vtopLoginForm button[onclick*="callGoogleValidation"], #vtopLoginForm button:has-text("Submit"), #submitBtn, #vtopLoginForm button[type="submit"]'
      )
      .first();
    await Promise.all([
      Promise.race([
        page.waitForSelector('#navbarDropdown, #captchaStr, #vtopLoginForm .text-danger, .alert-danger', { timeout: 10000 }),
        page.waitForLoadState('domcontentloaded', { timeout: 10000 }),
      ]).catch(() => undefined),
      submitBtn.click(),
    ]);

    await page.waitForTimeout(250);
    const currentUrl = page.url();
    const html = await page.content();

    if (
      (await captchaInput.count()) > 0 &&
      (await captchaInput.isVisible().catch(() => false)) &&
      (await captchaImg.count()) > 0
    ) {
      const src = await captchaImg.getAttribute('src');
      const cookies = (await context.cookies()).map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
      }));
      const csrf =
        (await page.locator('input[name="_csrf"]').first().getAttribute('value').catch(() => null)) ??
        '';
      const playwrightSessionKey = randomUUID();
      playwrightSessions.set(playwrightSessionKey, {
        browser,
        context,
        page,
        createdAt: Date.now(),
      });
      keepAlive = true;
      return {
        cookies,
        csrfToken: csrf,
        contentHtml: '',
        captchaDataUrl: src ?? undefined,
        playwrightSessionKey,
      };
    }

    if (currentUrl.includes('/vtop/login') && /invalid|incorrect|wrong|not found/i.test(html)) {
      throw Errors.unauthorized('VTOP rejected the provided username or password.');
    }

    if (currentUrl.includes('/vtop/login')) {
      throw Errors.serviceUnavailable(
        'vtop.vit.ac.in is currently gating login behind Google reCAPTCHA (captchaType=2), which cannot be bypassed automatically. Try again later, switch Portal to VIT Events Portal (events.vit.ac.in), or use VTOP HTML import.'
      );
    }

    const cookies = (await context.cookies()).map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      httpOnly: c.httpOnly,
      secure: c.secure,
      sameSite: c.sameSite,
    }));
    const $ = cheerio.load(html);
    const csrfToken = $('input[name="_csrf"]').first().attr('value') ?? '';
    const liveKey = randomUUID();
    playwrightSessions.set(liveKey, {
      browser,
      context,
      page,
      createdAt: Date.now(),
    });
    keepAlive = true;
    return { cookies, csrfToken, contentHtml: html, playwrightSessionKey: liveKey };
  } finally {
    if (!keepAlive) {
      await context.close().catch(() => undefined);
    }
  }
}

async function submitVtopCaptchaInPlaywright(
  sessionKey: string,
  captcha: string
): Promise<{ cookies: VtopCookie[]; csrfToken: string; contentHtml: string; liveSessionKey: string } | null> {
  const session = playwrightSessions.get(sessionKey);
  if (!session) return null;
  playwrightSessions.delete(sessionKey);

  let keepAlive = false;
  try {
    await session.page.fill('#captchaStr, input[name="captchaStr"]', captcha.trim());
    const submitBtn = session.page
      .locator(
        '#vtopLoginForm button[onclick*="callBuiltValidation"], #vtopLoginForm button:has-text("Submit"), #submitBtn, #vtopLoginForm button[type="submit"]'
      )
      .first();
    await Promise.all([
      Promise.race([
        session.page.waitForSelector('#navbarDropdown, #vtopLoginForm .text-danger, .alert-danger', { timeout: 10000 }),
        session.page.waitForLoadState('domcontentloaded', { timeout: 10000 }),
      ]).catch(() => undefined),
      submitBtn.click(),
    ]);
    await session.page.waitForTimeout(250);

    const currentUrl = session.page.url();
    const html = await session.page.content();
    if (/vtopLoginForm/i.test(html) || currentUrl.includes('/vtop/login')) {
      const portalReason = extractVtopLoginError(html);
      throw Errors.unauthorized(
        portalReason
          ? `VTOP login failed: ${portalReason}`
          : 'VTOP rejected the username, password, or CAPTCHA.'
      );
    }

    const cookies = (await session.context.cookies()).map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      httpOnly: c.httpOnly,
      secure: c.secure,
      sameSite: c.sameSite,
    }));
    const $ = cheerio.load(html);
    const csrfToken = $('input[name="_csrf"]').first().attr('value') ?? '';
    const liveSessionKey = randomUUID();
    playwrightSessions.set(liveSessionKey, {
      browser: session.browser,
      context: session.context,
      page: session.page,
      createdAt: Date.now(),
    });
    keepAlive = true;
    return { cookies, csrfToken, contentHtml: html, liveSessionKey };
  } finally {
    if (!keepAlive) {
      await session.context.close().catch(() => undefined);
    }
  }
}

async function captureStudentDataWithCookies(
  cookies: VtopCookie[],
  registration?: string,
  liveContext?: BrowserContext,
  cachedTimetable: TimetableSnapshot | null = null,
  captureOptions: { syncTimetable?: boolean; syncEvents?: boolean } = {}
) {
  const context = liveContext ?? await (await getWarmBrowser()).newContext();
  let page: Page | undefined;
  let createdPage = false;
  try {
    if (!liveContext) {
      await context.addCookies(cookies.map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        ...(cookie.domain && cookie.path && /^(?:\.?vit\.ac\.in|\.?vtop\.vit\.ac\.in)$/i.test(cookie.domain)
          ? { domain: cookie.domain, path: cookie.path, httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: cookie.sameSite }
          : { url: vtopStudentDashboard }),
      })));
    } else {
      const openPage = liveContext.pages().find((p) => !p.isClosed() && p.url().includes('vtop.vit.ac.in/vtop/content'));
      if (openPage) {
        page = openPage;
      }
    }
    if (!page) {
      page = await context.newPage();
      createdPage = true;
      page.setDefaultTimeout(10_000);
      await enableFastCaptureRouting(page);
      await page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    } else {
      page.setDefaultTimeout(10_000);
      await enableFastCaptureRouting(page);
    }
    const studentCapture = await captureVtopStudentData(page, registration, cachedTimetable, captureOptions);
    return studentCapture ? { studentCapture, cookies: await context.cookies(vtopStudentDashboard) } : null;
  } finally {
    if (createdPage) {
      await page?.close().catch(() => undefined);
    } else {
      await page?.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
    }
    if (!liveContext) await context.close().catch(() => undefined);
  }
}

async function captureStudentDataFromLogin(
  sessionKey: string | undefined,
  registration?: string,
  cachedTimetable: TimetableSnapshot | null = null,
  captureOptions: { syncTimetable?: boolean; syncEvents?: boolean } = {}
) {
  const session = sessionKey && playwrightSessions.get(sessionKey);
  if (!session) throw Errors.conflict('The VTOP sign-in expired. Start a new connection from Alerts & Account.');
  session.page.setDefaultTimeout(10_000);
  try {
    await enableFastCaptureRouting(session.page);
    const studentCapture = await captureVtopStudentData(session.page, registration, cachedTimetable, captureOptions);
    if (!studentCapture) throw Errors.unauthorized('VTOP session expired. Connect VTOP again in Alerts & Account.');
    return { studentCapture, cookies: await session.context.cookies(vtopStudentDashboard) };
  } catch (error) {
    playwrightSessions.delete(sessionKey);
    await session.context.close().catch(() => undefined);
    throw error;
  } finally {
    await session.page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
  }
}

async function initEventsPortalChallenge(): Promise<{
  cookies: VtopCookie[];
  csrfToken: string;
  captchaDataUrl: string;
}> {
  const r1 = await fetch('https://events.vit.ac.in/', { signal: AbortSignal.timeout(8000) });
  const h1 = await r1.text();
  let cookies = mergeSetCookies([], r1.headers.getSetCookie?.() ?? []);
  const $ = cheerio.load(h1);
  const csrfToken = $('input[name="csrf_test_name"]').val()?.toString() ?? '';

  const capRes = await fetch('https://events.vit.ac.in/Captcha/generate?form_id=login', {
    method: 'GET',
    headers: {
      Cookie: cookiesToHeader(cookies),
      'X-Requested-With': 'XMLHttpRequest',
      Referer: 'https://events.vit.ac.in/',
    },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);

  let captchaDataUrl = '';
  if (capRes?.ok) {
    cookies = mergeSetCookies(cookies, capRes.headers.getSetCookie?.() ?? []);
    const capText = await capRes.text();
    let capHtml = capText;
    try {
      const capJson = JSON.parse(capText) as { image?: string };
      if (capJson.image) capHtml = capJson.image;
    } catch {
      // Raw HTML fallback
    }
    const imgSrc = capHtml.match(/src=["']([^"']+)["']/i)?.[1];
    if (imgSrc) {
      if (imgSrc.startsWith('data:')) {
        captchaDataUrl = imgSrc;
      } else {
        const imgUrl = imgSrc.startsWith('http')
          ? imgSrc
          : `https://events.vit.ac.in/${imgSrc.replace(/^\/+/, '')}`;
        const imgRes = await fetch(imgUrl, {
          headers: { Cookie: cookiesToHeader(cookies) },
          signal: AbortSignal.timeout(8000),
        });
        const buf = Buffer.from(await imgRes.arrayBuffer());
        const mime = imgRes.headers.get('content-type') ?? 'image/png';
        captchaDataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      }
    }
  }

  return { cookies, csrfToken, captchaDataUrl };
}

export interface VtopLiveAdapter {
  authenticateAndFetchEvents: (opts: {
    portal: VtopPortalKind;
    username: string;
    password: string;
    cookies?: VtopCookie[];
    csrfToken?: string;
    captcha?: string;
    playwrightSessionKey?: string;
    liveContext?: BrowserContext;
    expectedRegistration?: string;
    cachedTimetable?: TimetableSnapshot | null;
    syncTimetable?: boolean;
    syncEvents?: boolean;
  }) => Promise<{
    cookies: VtopCookie[];
    csrfToken: string;
    events: ParsedVtopEvent[];
    studentCapture?: VtopStudentCapture;
    liveSessionKey?: string;
    captchaRequired?: { captchaDataUrl: string; playwrightSessionKey?: string };
  }>;
  submitEventRegistration: (opts: {
    cookies: VtopCookie[];
    csrfToken: string;
    event: CampusEvent;
  }) => Promise<{ confirmed: boolean; message: string }>;
  registerDirectVtopEvent?: (opts: {
    cookies: VtopCookie[];
    liveContext?: BrowserContext;
    expectedRegistration?: string;
    eventId: string;
    title: string;
  }) => Promise<{ registered: boolean; alreadyRegistered?: boolean; message: string; cookies?: VtopCookie[] }>;
  readAcademicCalendar?: (opts: {
    cookies: VtopCookie[];
    liveContext?: BrowserContext;
    expectedRegistration: string;
    semesterId?: string;
    groupId?: string;
  }) => Promise<AcademicCalendarResult>;
}

const defaultAdapter: VtopLiveAdapter = {
  async readAcademicCalendar({ cookies, liveContext, expectedRegistration, semesterId, groupId }) {
    const context = liveContext ?? await (await getWarmBrowser()).newContext();
    let page: Page | undefined;
    try {
      if (!liveContext) {
        await context.addCookies(cookies.map(({ name, value, domain, path, httpOnly, secure, sameSite }) => ({
          name, value,
          ...(domain && path && /^(?:\.?vit\.ac\.in|\.?vtop\.vit\.ac\.in)$/i.test(domain)
            ? { domain, path, httpOnly, secure, sameSite } : { url: vtopStudentDashboard }),
        })));
      }
      page = await context.newPage();
      page.setDefaultTimeout(6500);
      await enableFastCaptureRouting(page);
      await page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 12_000 });
      return await captureVtopAcademicCalendar(page, expectedRegistration, semesterId, groupId);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw Errors.serviceUnavailable('VTOP did not return the academic calendar. Try syncing it again.');
    } finally {
      await page?.close().catch(() => undefined);
      if (!liveContext) await context.close().catch(() => undefined);
    }
  },
  async authenticateAndFetchEvents({
    portal,
    username,
    password,
    cookies,
    csrfToken,
    captcha,
    playwrightSessionKey,
    liveContext,
    expectedRegistration,
    cachedTimetable = null,
    syncTimetable = false,
    syncEvents = true,
  }) {
    if (portal === 'EVENTS_PORTAL') {
      // Try existing session cookies first when no new CAPTCHA submission was provided
      if (cookies?.length && !captcha) {
        try {
          const dashRes = await fetch('https://events.vit.ac.in/Events', {
            headers: { Cookie: cookiesToHeader(cookies) },
            signal: AbortSignal.timeout(10000),
          });
          const dashHtml = await dashRes.text();
          if (dashRes.ok && !/Users\/userLogin|loadCaptcha/i.test(dashHtml)) {
            const events = parseVtopEventsHtml(dashHtml, 'VIT_EVENTS', 'https://events.vit.ac.in');
            return { cookies, csrfToken: csrfToken ?? '', events };
          }
        } catch {
          // Fall through to fresh CAPTCHA challenge
        }
      }

      if (!captcha || !cookies?.length) {
        const init = await initEventsPortalChallenge();
        return {
          cookies: init.cookies,
          csrfToken: init.csrfToken,
          events: [],
          captchaRequired: { captchaDataUrl: init.captchaDataUrl },
        };
      }
      const loginResult = await fetchWithCookieJar('https://events.vit.ac.in/Users/checkSignInUser', {
        method: 'POST',
        cookies,
        origin: 'https://events.vit.ac.in',
        referer: 'https://events.vit.ac.in/',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({
          emailId: username.trim(),
          password,
          captcha: captcha.trim().toUpperCase(),
          csrf_test_name: csrfToken ?? '',
        }),
        signal: AbortSignal.timeout(10000),
      });
      const updatedCookies = loginResult.cookies;
      const loginText = loginResult.html;
      let nextCsrf = csrfToken ?? '';
      try {
        const obj = JSON.parse(loginText) as {
          type?: string;
          message?: string;
          csrfHash?: string;
        };
        if (obj.csrfHash) nextCsrf = obj.csrfHash;
        if (obj.type === 'error') {
          throw Errors.unauthorized(obj.message || 'VIT Events Portal rejected credentials or CAPTCHA.');
        }
      } catch (err) {
        if (err instanceof Error && err.message !== 'Unexpected' && !/JSON/i.test(err.message)) {
          throw err;
        }
      }
      if (/invalid|incorrect|wrong captcha/i.test(loginText)) {
        throw Errors.unauthorized('VIT Events Portal rejected credentials or CAPTCHA.');
      }
      const dashResult = await fetchWithCookieJar('https://events.vit.ac.in/Home/index', {
        method: 'GET',
        cookies: updatedCookies,
        referer: 'https://events.vit.ac.in/',
        signal: AbortSignal.timeout(10000),
      });
      const dashHtml = dashResult.html;
      const events = parseVtopEventsHtml(dashHtml, 'VIT_EVENTS', 'https://events.vit.ac.in');
      return { cookies: dashResult.cookies, csrfToken: nextCsrf, events };
    }

    if ((liveContext || cookies?.length) && !captcha) {
      const existing = await captureStudentDataWithCookies(cookies ?? [], expectedRegistration, liveContext, cachedTimetable, {
        syncTimetable,
        syncEvents,
      });
      if (existing) return { ...existing, csrfToken: csrfToken ?? '', events: [] };
      if (!password) throw new AppError(409, 'VTOP_SESSION_EXPIRED', 'VTOP session expired. Reconnect in Alerts & Account to sync again.');
    }

    if (captcha) {
      const login = playwrightSessionKey && await submitVtopCaptchaInPlaywright(playwrightSessionKey, captcha);
      if (!login) throw Errors.conflict('The VTOP CAPTCHA expired. Start a new connection from Alerts & Account.');
      const captured = await captureStudentDataFromLogin(login.liveSessionKey, expectedRegistration, cachedTimetable, {
        syncTimetable,
        syncEvents,
      });
      return { ...captured, csrfToken: login.csrfToken, events: [], liveSessionKey: login.liveSessionKey };
    }

    // Playwright path for VTOP (handles invisible reCAPTCHA + session cookies)
    const auth = await authenticateWithPlaywright(username, password);
    if (auth.captchaDataUrl) {
      return {
        cookies: auth.cookies,
        csrfToken: auth.csrfToken,
        events: [],
        captchaRequired: {
          captchaDataUrl: auth.captchaDataUrl,
          playwrightSessionKey: auth.playwrightSessionKey,
        },
      };
    }

    const captured = await captureStudentDataFromLogin(auth.playwrightSessionKey, expectedRegistration, cachedTimetable, {
      syncTimetable,
      syncEvents,
    });
    return { ...captured, csrfToken: auth.csrfToken, events: [], liveSessionKey: auth.playwrightSessionKey };
  },

  async submitEventRegistration({ cookies, csrfToken, event }) {
    const payload = (event.vtopActionPayload ?? {}) as {
      actionUrl?: string;
      method?: 'POST' | 'GET';
      params?: Record<string, string>;
    };
    const targetUrl = payload.actionUrl ?? event.registrationUrl;
    if (!targetUrl) {
      return { confirmed: true, message: 'Registered locally (no external action URL on event).' };
    }

    const method = payload.method ?? 'POST';
    const bodyParams = new URLSearchParams({
      ...(payload.params ?? {}),
      ...(csrfToken ? { _csrf: csrfToken } : {}),
    });

    const res = await fetch(targetUrl, {
      method,
      headers: {
        Cookie: cookiesToHeader(cookies),
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: method === 'POST' ? bodyParams : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (!res.ok || /vtopLoginForm|session\/expired/i.test(text)) {
      throw Errors.serviceUnavailable('VTOP session expired while submitting registration. Please reconnect VTOP.');
    }
    return {
      confirmed: true,
      message: 'Registration submitted to VTOP and synced locally.',
    };
  },

  async registerDirectVtopEvent({ cookies, liveContext, expectedRegistration, eventId, title }) {
    const context = liveContext ?? await (await getWarmBrowser()).newContext();
    let page: Page | undefined;
    try {
      if (!liveContext) {
        await context.addCookies(cookies.map((cookie) => ({
          name: cookie.name,
          value: cookie.value,
          ...(cookie.domain && cookie.path && /^(?:\.?vit\.ac\.in|\.?vtop\.vit\.ac\.in)$/i.test(cookie.domain)
            ? { domain: cookie.domain, path: cookie.path, httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: cookie.sameSite }
            : { url: vtopStudentDashboard }),
        })));
      }
      page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await enableFastCaptureRouting(page);
      await page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 15_000 });
      const result = await registerVtopEventWithPage(page, expectedRegistration, { eventId, title });
      if (!result) {
        throw new AppError(409, 'VTOP_SESSION_EXPIRED', 'VTOP session expired. Reconnect in Alerts & Account to register.');
      }
      return { ...result, cookies: await context.cookies(vtopStudentDashboard) };
    } catch (error) {
      if (error instanceof Error && error.message === 'VTOP_SESSION_EXPIRED') {
        throw new AppError(409, 'VTOP_SESSION_EXPIRED', 'VTOP session expired. Reconnect in Alerts & Account to register.');
      }
      if (error instanceof Error && error.message === 'EVENT_NOT_FOUND') {
        throw Errors.notFound('VTOP event on Event Registration');
      }
      if (error instanceof Error && error.message === 'NO_VTOP_REGISTER_ACTION') {
        throw Errors.conflict('Direct registration button was unavailable on VTOP for this event.');
      }
      if (error instanceof Error && error.message === 'VTOP_EVENT_FULL') {
        throw Errors.conflict('VTOP shows that the registration limit for this event has been reached.');
      }
      if (error instanceof Error && error.message === 'VTOP_EVENT_CLOSED') {
        throw Errors.conflict('Registration is closed on VTOP for this event.');
      }
      if (error instanceof Error && error.message === 'VTOP_REGISTRATION_UNVERIFIED') {
        throw Errors.conflict('VTOP did not verify the registration. Check Registered Events in VTOP before trying again.');
      }
      if (error instanceof Error) {
        // eslint-disable-next-line no-control-regex
        const cleaned = error.message.replace(/\u001b\[[0-9;]*m/g, '').trim();
        if (/Call log:/i.test(cleaned) || /Timeout \d+ms exceeded/i.test(cleaned)) {
          throw Errors.serviceUnavailable('Could not complete VTOP registration right now. Please try again.');
        }
        if (cleaned !== error.message) {
          throw Errors.serviceUnavailable(cleaned);
        }
      }
      throw error;
    } finally {
      await page?.close().catch(() => undefined);
      if (!liveContext) await context.close().catch(() => undefined);
    }
  },
};

let activeAdapter: VtopLiveAdapter = defaultAdapter;

export function setVtopLiveAdapterForTest(adapter: VtopLiveAdapter | null): void {
  activeAdapter = adapter ?? defaultAdapter;
}

export function getVtopAcademicCalendar(user: UserProfile): AcademicCalendarResult {
  const connection = user.vtopPortal === 'EVENTS_PORTAL' ? null : readVtopConnection(user.vtopCookiesEncrypted);
  return connection?.calendar
    ? { state: 'ready', calendar: connection.calendar }
    : { state: 'empty', canSync: user.vtopPortal !== 'EVENTS_PORTAL' &&
      Boolean(connection?.cookies.length || getLiveVtopSession(user.id)) };
}

export async function syncVtopAcademicCalendar(user: UserProfile, groupId?: string): Promise<AcademicCalendarResult> {
  const existing = getVtopAcademicCalendar(user);
  if (existing.state === 'ready') return existing;
  if (existing.state !== 'empty' || !existing.canSync) {
    throw Errors.conflict('Connect your VTOP Student Portal in Alerts & Account before syncing the academic calendar.');
  }

  const prior = readVtopConnection(user.vtopCookiesEncrypted);
  const registration = expectedVtopRegistration(user, user.vtopUsername ?? '', prior ?? undefined);
  if (!registration) throw Errors.conflict('Reconnect your VTOP student account to verify the calendar owner.');
  const capture = activeAdapter.readAcademicCalendar ?? defaultAdapter.readAcademicCalendar!;
  const result = await capture({
    cookies: prior?.cookies ?? [], liveContext: getLiveVtopSession(user.id)?.context,
    expectedRegistration: registration, semesterId: prior?.feeds?.timetable.snapshot?.semesterId, groupId,
  });
  if (result.state === 'ready') {
    await getPrisma().userProfile.update({
      where: { id: user.id, vtopCookiesEncrypted: user.vtopCookiesEncrypted },
      data: { vtopCookiesEncrypted: saveVtopConnection({
        cookies: [], csrfToken: '', ...prior, registration, calendar: result.calendar,
      }) },
    });
  }
  return result;
}

async function upsertSyncedEvents(events: ParsedVtopEvent[]): Promise<CampusEvent[]> {
  const prisma = getPrisma();
  const saved: CampusEvent[] = [];

  for (const ev of events) {
    const upserted = await prisma.campusEvent.upsert({
      where: { externalEventId: ev.externalEventId },
      update: {
        title: ev.title,
        description: ev.description,
        venue: ev.venue,
        startsAt: ev.startsAt,
        endsAt: ev.endsAt,
        capacity: ev.capacity,
        registrationUrl: ev.registrationUrl,
        externalSource: ev.externalSource,
        vtopActionPayload: (ev.vtopActionPayload ?? undefined) as object | undefined,
      },
      create: {
        title: ev.title,
        description: ev.description,
        venue: ev.venue,
        startsAt: ev.startsAt,
        endsAt: ev.endsAt,
        capacity: ev.capacity,
        registrationUrl: ev.registrationUrl,
        isInternalRegistration: true,
        externalSource: ev.externalSource,
        externalEventId: ev.externalEventId,
        vtopActionPayload: (ev.vtopActionPayload ?? undefined) as object | undefined,
      },
    });
    saved.push(upserted);
  }

  return saved;
}

/**
 * Connects the selected portal and syncs the data available to that account.
 */
export async function connectVtopAccount(
  user: UserProfile,
  input: VtopConnectInput
): Promise<VtopConnectResult> {
  assertVtopEncryptionReady();
  pruneExpiredChallenges();
  const prisma = getPrisma();
  const portal: VtopPortalKind = input.portal ?? 'VTOP';

  let pending: PendingChallenge | undefined;
  if (input.challengeId) {
    pending = pendingChallenges.get(input.challengeId);
    if (!pending || pending.userId !== user.id) {
      throw Errors.badRequest('CAPTCHA challenge expired or invalid. Please retry.');
    }
    if (pending.username.trim().toLowerCase() !== input.username.trim().toLowerCase() ||
      (input.portal && pending.portal !== input.portal)) {
      throw Errors.badRequest('This CAPTCHA belongs to the previous login. Start a new VTOP login to change accounts.');
    }
    pendingChallenges.delete(input.challengeId);
  } else {
    clearPendingVtopChallenges(user.id);
  }

  const activePortal = pending?.portal ?? portal;
  const username = (pending?.username ?? input.username).trim();
  const sameStudent = user.vtopPortal === 'VTOP' && user.vtopUsername?.toUpperCase() === username.toUpperCase();
  const prior = sameStudent ? readVtopConnection(user.vtopCookiesEncrypted) : null;
  const cachedTimetable = prior?.feeds?.timetable?.snapshot ?? null;
  const authResult = await activeAdapter.authenticateAndFetchEvents({
    portal: activePortal,
    username,
    password: pending?.password || input.password,
    cookies: pending?.cookies,
    csrfToken: pending?.csrfToken,
    captcha: input.captcha,
    playwrightSessionKey: pending?.playwrightSessionKey,
    expectedRegistration: activePortal === 'VTOP' ? expectedVtopRegistration(user, username, prior ?? undefined) : undefined,
    cachedTimetable: activePortal === 'VTOP' ? cachedTimetable : null,
  });

  if (authResult.captchaRequired) {
    const challengeId = randomUUID();
    pendingChallenges.set(challengeId, {
      userId: user.id,
      portal: pending?.portal ?? portal,
      username: pending?.username ?? input.username,
      password: pending?.password || input.password,
      saveCredentials: pending?.saveCredentials ?? Boolean(input.saveCredentials),
      cookies: authResult.cookies,
      csrfToken: authResult.csrfToken,
      playwrightSessionKey: authResult.captchaRequired.playwrightSessionKey,
      createdAt: Date.now(),
    });

    return {
      status: 'CAPTCHA_REQUIRED',
      portal: pending?.portal ?? portal,
      challengeId,
      captchaDataUrl: authResult.captchaRequired.captchaDataUrl,
      savedCredentials: false,
      syncedEventsCount: 0,
      events: [],
      message: 'Please enter the CAPTCHA shown from the VIT portal to complete sign-in.',
    };
  }

  const saveCredentials = pending?.saveCredentials ?? Boolean(input.saveCredentials);
  const password = pending?.password || input.password;

  promotePlaywrightSessionToUser(user.id, authResult.liveSessionKey);
  if (activePortal === 'EVENTS_PORTAL') clearLiveVtopSession(user.id);
  const feeds = activePortal === 'VTOP' ? updateVtopFeeds(authResult.studentCapture, prior?.feeds) : undefined;
  const cookiePayload = saveVtopConnection({ cookies: authResult.cookies, csrfToken: authResult.csrfToken, feeds, calendar: prior?.calendar,
    registration: authResult.studentCapture?.registration ?? prior?.registration });

  await prisma.userProfile.update({
    where: { id: user.id },
    data: {
      vtopUsername: username,
      vtopPortal: activePortal,
      vtopCookiesEncrypted: cookiePayload,
      vtopPasswordEncrypted: saveCredentials ? encryptVtopSecret(password) : null,
      vtopSyncedAt: new Date(),
    },
  });

  const upsertedEvents = activePortal === 'EVENTS_PORTAL' ? await upsertSyncedEvents(authResult.events) : [];
  const syncedEventsCount = authResult.studentCapture?.events?.events.length ?? upsertedEvents.length;
  const syncedTimetableSlots = authResult.studentCapture?.timetable?.slots.length ?? null;
  const timetableSkipped = Boolean(authResult.studentCapture?.timetableSkipped);
  const message = activePortal === 'VTOP'
    ? studentSyncMessage(
      syncedEventsCount,
      feeds?.events.state === 'ready',
      syncedTimetableSlots,
      timetableSkipped,
      authResult.studentCapture?.timetable?.semester
    )
    : `Connected to VIT Events Portal. Synced ${syncedEventsCount} event(s).`;

  await dispatchNotification({
    userId: user.id,
    module: 'INTEGRATION',
    eventType: 'VTOP_SYNCED',
    title: 'VTOP Live Portal Connected',
    body: message,
    requirementHint: {
      matchesRequirement: true,
      requirementReason: 'Confirmation for VTOP portal connection',
    },
    payload: { portal: activePortal, syncedEventsCount, syncedTimetableSlots, timetableSkipped },
  }).catch(() => {
    console.warn('VTOP connection was saved but its confirmation notification could not be stored.');
  });

  return {
    status: 'CONNECTED',
    portal: activePortal,
    savedCredentials: saveCredentials,
    syncedEventsCount,
    syncedTimetableSlots,
    timetableSkipped,
    events: upsertedEvents.map((e) => ({
      id: e.id,
      title: e.title,
      venue: e.venue,
      startsAt: e.startsAt,
      externalSource: e.externalSource,
    })),
    message,
  };
}

function studentSyncMessage(
  eventCount: number,
  eventsSynced: boolean,
  timetableSlots: number | null,
  timetableSkipped = false,
  semesterName?: string,
  syncEvents = true
) {
  const timetable = timetableSkipped
    ? `Timetable cached for ${semesterName || 'current semester'} (${timetableSlots ?? 0} class slots — use Sync Timetable to refresh).`
    : timetableSlots === null
      ? 'Timetable could not be refreshed.'
      : `Timetable synced (${timetableSlots} class slots).`;
  if (!syncEvents) return timetable;
  const events = eventsSynced ? `Events synced (${eventCount}).` : 'Events could not be refreshed.';
  return `${events} ${timetable}`;
}

/**
 * Refreshes the connected portal using the student's session or saved credentials.
 */
export async function syncVtopEventsForUser(
  user: UserProfile,
  options: { syncTimetable?: boolean; syncEvents?: boolean } = {}
) {
  pruneExpiredChallenges();
  const prior = readVtopConnection(user.vtopCookiesEncrypted);
  const cachedTimetable = prior?.feeds?.timetable?.snapshot ?? null;
  const password = user.vtopPasswordEncrypted ? decryptVtopSecret(user.vtopPasswordEncrypted) : '';
  const portal = (user.vtopPortal as VtopPortalKind) || 'VTOP';
  const liveContext = portal === 'VTOP' ? getLiveVtopSession(user.id)?.context : undefined;
  const syncTimetable = Boolean(options.syncTimetable);
  const syncEvents = options.syncEvents !== false;

  if (!user.vtopUsername || (!liveContext && !prior?.cookies.length && !password)) {
    throw Errors.conflict('VTOP credentials are not connected. Reconnect in Alerts & Account to sync again.');
  }

  const prisma = getPrisma();
  clearPendingVtopChallenges(user.id);
  const res = await activeAdapter.authenticateAndFetchEvents({
    portal, username: user.vtopUsername, password, cookies: prior?.cookies, csrfToken: prior?.csrfToken, liveContext,
    expectedRegistration: portal === 'VTOP' ? expectedVtopRegistration(user, user.vtopUsername, prior ?? undefined) : undefined,
    cachedTimetable: portal === 'VTOP' ? cachedTimetable : null,
    syncTimetable,
    syncEvents,
  }).catch(async (error: unknown) => {
    if (error instanceof AppError && error.code === 'VTOP_SESSION_EXPIRED') {
      clearLiveVtopSession(user.id);
      await prisma.userProfile.update({
        where: { id: user.id },
        data: { vtopCookiesEncrypted: expiredVtopConnection(user.vtopCookiesEncrypted) },
      });
    }
    throw error;
  });

  if (res.captchaRequired) {
    const challengeId = randomUUID();
    pendingChallenges.set(challengeId, {
      userId: user.id,
      portal,
      username: user.vtopUsername,
      password,
      saveCredentials: Boolean(user.vtopPasswordEncrypted),
      cookies: res.cookies,
      csrfToken: res.csrfToken,
      playwrightSessionKey: res.captchaRequired.playwrightSessionKey,
      createdAt: Date.now(),
    });
    return {
      status: 'CAPTCHA_REQUIRED' as const,
      challengeId,
      captchaDataUrl: res.captchaRequired.captchaDataUrl,
      syncedEventsCount: 0,
      events: [],
    };
  }

  promotePlaywrightSessionToUser(user.id, res.liveSessionKey);
  const feeds = portal === 'VTOP' ? updateVtopFeeds(res.studentCapture, prior?.feeds) : undefined;
  await prisma.userProfile.update({
    where: { id: user.id },
    data: {
      vtopCookiesEncrypted: saveVtopConnection({ cookies: res.cookies, csrfToken: res.csrfToken, feeds, calendar: prior?.calendar,
        registration: res.studentCapture?.registration ?? prior?.registration }),
      vtopSyncedAt: new Date(),
    },
  });

  const upserted = portal === 'EVENTS_PORTAL' ? await upsertSyncedEvents(res.events) : [];
  const syncedEventsCount = res.studentCapture?.events?.events.length ?? upserted.length;
  const syncedTimetableSlots = res.studentCapture?.timetable?.slots.length ?? null;
  const timetableSkipped = Boolean(res.studentCapture?.timetableSkipped);
  return {
    status: 'CONNECTED' as const,
    syncedEventsCount,
    syncedTimetableSlots,
    timetableSkipped,
    message: portal === 'VTOP'
      ? studentSyncMessage(
        syncedEventsCount,
        feeds?.events.state === 'ready',
        syncedTimetableSlots,
        timetableSkipped,
        res.studentCapture?.timetable?.semester,
        syncEvents
      )
      : `Synced ${syncedEventsCount} live event(s) from VIT Events Portal.`,
    events: upserted,
  };
}

/**
 * Submits registration on VTOP/VIT Events for a VTOP-synced event so it reflects on VTOP.
 */
export async function registerOnExternalVtopEvent(user: UserProfile, event: CampusEvent) {
  let cookies: VtopCookie[] = [];
  let csrfToken = '';

  if (user.vtopCookiesEncrypted) {
    try {
      const parsed = JSON.parse(decryptVtopSecret(user.vtopCookiesEncrypted)) as {
        cookies: VtopCookie[];
        csrfToken?: string;
      };
      cookies = parsed.cookies ?? [];
      csrfToken = parsed.csrfToken ?? '';
    } catch {
      cookies = [];
    }
  }

  if (!cookies.length && user.vtopUsername && user.vtopPasswordEncrypted) {
    const password = decryptVtopSecret(user.vtopPasswordEncrypted);
    const portal = (user.vtopPortal as VtopPortalKind) || 'VTOP';
    const reauth = await activeAdapter.authenticateAndFetchEvents({
      portal,
      username: user.vtopUsername,
      password,
    });
    if (reauth.captchaRequired) {
      throw Errors.conflict('VTOP requires CAPTCHA verification. Please reconnect VTOP first.');
    }
    cookies = reauth.cookies;
    csrfToken = reauth.csrfToken;
  }

  if (!cookies.length) {
    throw Errors.conflict(
      'VTOP session not connected. Please enter your VTOP credentials so your registration reflects on VTOP.'
    );
  }

  return await activeAdapter.submitEventRegistration({ cookies, csrfToken, event });
}

/**
 * Registers directly on the VTOP Student Portal (`Events -> Event Registration`)
 * using the user's live VTOP session without redirecting out of VITSY.
 */
export async function registerDirectVtopEventForUser(
  user: UserProfile,
  input: { eventId: string; title: string }
) {
  pruneExpiredChallenges();
  if (user.vtopPortal === 'EVENTS_PORTAL') {
    throw Errors.conflict('Connect the VTOP Student Portal in Alerts & Account to register for VTOP events.');
  }
  const prior = readVtopConnection(user.vtopCookiesEncrypted);
  const liveContext = getLiveVtopSession(user.id)?.context;
  let cookies = prior?.cookies ?? [];

  if (!liveContext && !cookies.length && user.vtopUsername && user.vtopPasswordEncrypted) {
    const password = decryptVtopSecret(user.vtopPasswordEncrypted);
    const reauth = await activeAdapter.authenticateAndFetchEvents({
      portal: 'VTOP',
      username: user.vtopUsername,
      password,
      expectedRegistration: expectedVtopRegistration(user, user.vtopUsername, prior ?? undefined),
      cachedTimetable: prior?.feeds?.timetable?.snapshot ?? null,
    });
    if (reauth.captchaRequired) {
      throw Errors.conflict('VTOP requires CAPTCHA verification. Reconnect in Alerts & Account first.');
    }
    promotePlaywrightSessionToUser(user.id, reauth.liveSessionKey);
    cookies = reauth.cookies;
  }

  if (!liveContext && !cookies.length) {
    throw Errors.conflict('VTOP session is not live. Connect VTOP in Alerts & Account to register directly.');
  }

  const handler = activeAdapter.registerDirectVtopEvent ?? defaultAdapter.registerDirectVtopEvent!;
  const prisma = getPrisma();
  const registration = await handler({
    cookies,
    liveContext: getLiveVtopSession(user.id)?.context ?? liveContext,
    expectedRegistration: expectedVtopRegistration(user, user.vtopUsername ?? '', prior ?? undefined),
    eventId: input.eventId,
    title: input.title,
  }).catch(async (error: unknown) => {
    if (error instanceof AppError && error.code === 'VTOP_SESSION_EXPIRED') {
      clearLiveVtopSession(user.id);
      await prisma.userProfile.update({
        where: { id: user.id },
        data: { vtopCookiesEncrypted: expiredVtopConnection(user.vtopCookiesEncrypted) },
      });
    }
    throw error;
  });

  if (!registration.registered) {
    throw Errors.conflict('VTOP did not verify the registration. Check Registered Events in VTOP before trying again.');
  }

  const updatedConnection = markVtopEventRegistered(user.vtopCookiesEncrypted, input.eventId);
  if (updatedConnection || registration.cookies?.length) {
    const nextEncrypted = updatedConnection ?? user.vtopCookiesEncrypted;
    const parsed = readVtopConnection(nextEncrypted);
    await prisma.userProfile.update({
      where: { id: user.id },
      data: {
        vtopCookiesEncrypted: parsed && registration.cookies?.length
          ? saveVtopConnection({ ...parsed, cookies: registration.cookies })
          : nextEncrypted,
        vtopSyncedAt: new Date(),
      },
    });
  }

  if (!registration.alreadyRegistered) await dispatchNotification({
    userId: user.id,
    module: 'EVENTS',
    eventType: 'EVENT_REGISTERED',
    title: `Registered on VTOP: ${input.title}`,
    body: registration.message,
    requirementHint: {
      matchesRequirement: true,
      requirementReason: 'Confirmation for direct VTOP event registration',
    },
    payload: { eventId: input.eventId, title: input.title, alreadyRegistered: Boolean(registration.alreadyRegistered) },
  }).catch(() => undefined);

  return {
    registered: true,
    alreadyRegistered: Boolean(registration.alreadyRegistered),
    eventId: input.eventId,
    title: input.title,
    message: registration.message,
  };
}
