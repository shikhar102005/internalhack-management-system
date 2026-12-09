import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { CampusEvent, UserProfile } from '../../generated/prisma/client.js';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { decryptVtopSecret, encryptVtopSecret } from './vtop-crypto.js';
import { parseVtopEventsHtml, type ParsedVtopEvent } from './vtop-events-parser.js';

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
  page: Page;
  createdAt: number;
}

const pendingChallenges = new Map<string, PendingChallenge>();
const playwrightSessions = new Map<string, PlaywrightSession>();
const liveVtopSessions = new Map<string, LiveVtopSession>();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const LIVE_SESSION_TTL_MS = 15 * 60 * 1000;

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [id, ch] of pendingChallenges.entries()) {
    if (now - ch.createdAt > CHALLENGE_TTL_MS) {
      if (ch.playwrightSessionKey) {
        const ps = playwrightSessions.get(ch.playwrightSessionKey);
        playwrightSessions.delete(ch.playwrightSessionKey);
        if (ps) void ps.browser.close().catch(() => undefined);
      }
      pendingChallenges.delete(id);
    }
  }
  for (const [key, ps] of playwrightSessions.entries()) {
    if (now - ps.createdAt > CHALLENGE_TTL_MS) {
      playwrightSessions.delete(key);
      void ps.browser.close().catch(() => undefined);
    }
  }
  for (const [userId, ls] of liveVtopSessions.entries()) {
    if (now - ls.createdAt > LIVE_SESSION_TTL_MS || ls.page.isClosed()) {
      liveVtopSessions.delete(userId);
      void ls.browser.close().catch(() => undefined);
    }
  }
}

export function getLiveVtopSession(userId: string): LiveVtopSession | null {
  pruneExpiredChallenges();
  const session = liveVtopSessions.get(userId);
  if (!session) return null;
  if (session.page.isClosed()) {
    liveVtopSessions.delete(userId);
    void session.browser.close().catch(() => undefined);
    return null;
  }
  session.createdAt = Date.now();
  return session;
}

export function clearLiveVtopSession(userId: string): void {
  const session = liveVtopSessions.get(userId);
  if (session) {
    liveVtopSessions.delete(userId);
    void session.browser.close().catch(() => undefined);
  }
}

function promotePlaywrightSessionToUser(userId: string, sessionKey?: string): void {
  if (!sessionKey) return;
  const ps = playwrightSessions.get(sessionKey);
  if (!ps) return;
  playwrightSessions.delete(sessionKey);
  clearLiveVtopSession(userId);
  liveVtopSessions.set(userId, {
    browser: ps.browser,
    context: ps.context,
    page: ps.page,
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

async function launchBrowser() {
  const { chromium } = await import('playwright-core');
  for (const channel of ['msedge', 'chrome'] as const) {
    try {
      return await chromium.launch({
        headless: true,
        channel,
        args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
      });
    } catch {
      // Try next installed browser channel
    }
  }
  return await chromium.launch({
    headless: true,
    args: ['--no-sandbox'],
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
  const browser = await launchBrowser();
  let keepAlive = false;
  try {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);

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
      page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined),
      submitBtn.click(),
    ]);

    await page.waitForTimeout(1200);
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
      await browser.close();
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
      session.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined),
      submitBtn.click(),
    ]);
    await session.page.waitForTimeout(800);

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
      await session.browser.close().catch(() => undefined);
    }
  }
}

async function fetchVtopEventPages(
  cookies: VtopCookie[],
  csrfToken: string,
  contentHtml: string,
  username = ''
): Promise<ParsedVtopEvent[]> {
  const cookieHeader = cookiesToHeader(cookies);
  const $ = cheerio.load(contentHtml || '<html></html>');
  const candidateUrls = new Set<string>([
    '/vtop/events/student/eventRegistration',
  ]);

  // Discover any event/club/workshop menu links inside the authenticated VTOP shell
  $('a[data-url], a[href], button[data-url]').each((_, el) => {
    const url = $(el).attr('data-url') ?? $(el).attr('href') ?? '';
    const text = $(el).text().toLowerCase();
    if (
      url &&
      !url.startsWith('#') &&
      !url.startsWith('javascript:') &&
      /(event|club|chapter|fest|workshop|seminar)/i.test(`${url} ${text}`)
    ) {
      candidateUrls.add(url);
    }
  });

  const collected: ParsedVtopEvent[] = [];
  const seen = new Set<string>();

  const fetches = Array.from(candidateUrls).slice(0, 8).map(async (rawPath) => {
    const fullUrl = rawPath.startsWith('http')
      ? rawPath
      : `https://vtop.vit.ac.in${rawPath.startsWith('/') ? '' : '/'}${rawPath}`;
    try {
      const res = await fetch(fullUrl, {
        method: csrfToken ? 'POST' : 'GET',
        headers: {
          Cookie: cookieHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: csrfToken
          ? new URLSearchParams({
              _csrf: csrfToken,
              authorizedID: username.trim().toUpperCase(),
            })
          : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return;
      const html = await res.text();
      if (/vtopLoginForm|session\/expired/i.test(html)) return;
      const parsed = parseVtopEventsHtml(html, 'VTOP', 'https://vtop.vit.ac.in');
      for (const ev of parsed) {
        if (!seen.has(ev.externalEventId)) {
          seen.add(ev.externalEventId);
          collected.push(ev);
        }
      }
    } catch {
      // Ignore unreachable candidate endpoints
    }
  });

  await Promise.all(fetches);
  return collected;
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
  }) => Promise<{
    cookies: VtopCookie[];
    csrfToken: string;
    events: ParsedVtopEvent[];
    liveSessionKey?: string;
    captchaRequired?: { captchaDataUrl: string; playwrightSessionKey?: string };
  }>;
  submitEventRegistration: (opts: {
    cookies: VtopCookie[];
    csrfToken: string;
    event: CampusEvent;
  }) => Promise<{ confirmed: boolean; message: string }>;
}

const defaultAdapter: VtopLiveAdapter = {
  async authenticateAndFetchEvents({
    portal,
    username,
    password,
    cookies,
    csrfToken,
    captcha,
    playwrightSessionKey,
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

    // VTOP Portal: try existing cookies first if supplied and no new CAPTCHA submission
    if (cookies?.length && !captcha) {
      const events = await fetchVtopEventPages(cookies, csrfToken ?? '', '', username);
      if (events.length > 0) {
        return { cookies, csrfToken: csrfToken ?? '', events };
      }
    }

    // If user submitted a CAPTCHA for VTOP built-in captcha
    if (captcha && playwrightSessionKey) {
      const pwResult = await submitVtopCaptchaInPlaywright(playwrightSessionKey, captcha);
      if (pwResult) {
        const events = await fetchVtopEventPages(
          pwResult.cookies,
          pwResult.csrfToken,
          pwResult.contentHtml,
          username
        );
        return {
          cookies: pwResult.cookies,
          csrfToken: pwResult.csrfToken,
          events,
          liveSessionKey: pwResult.liveSessionKey,
        };
      }
    }

    if (captcha && cookies?.length) {
      const loginResult = await fetchWithCookieJar('https://vtop.vit.ac.in/vtop/login', {
        method: 'POST',
        cookies,
        origin: 'https://vtop.vit.ac.in',
        referer: 'https://vtop.vit.ac.in/vtop/login',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          _csrf: csrfToken ?? '',
          username: username.trim().toUpperCase(),
          password,
          captchaStr: captcha.trim(),
          gResponse: '',
        }),
        signal: AbortSignal.timeout(12000),
      });
      const nextCookies = loginResult.cookies;
      const html = loginResult.html;
      if (/vtopLoginForm/i.test(html) || loginResult.url.includes('/vtop/login')) {
        const portalReason = extractVtopLoginError(html);
        throw Errors.unauthorized(
          portalReason
            ? `VTOP login failed: ${portalReason}`
            : 'VTOP rejected the username, password, or CAPTCHA.'
        );
      }
      const $ = cheerio.load(html);
      const nextCsrf = $('input[name="_csrf"]').first().attr('value') ?? csrfToken ?? '';
      const events = await fetchVtopEventPages(nextCookies, nextCsrf, html, username);
      return { cookies: nextCookies, csrfToken: nextCsrf, events };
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

    const events = await fetchVtopEventPages(auth.cookies, auth.csrfToken, auth.contentHtml, username);
    return {
      cookies: auth.cookies,
      csrfToken: auth.csrfToken,
      events,
      liveSessionKey: auth.playwrightSessionKey,
    };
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
};

let activeAdapter: VtopLiveAdapter = defaultAdapter;

export function setVtopLiveAdapterForTest(adapter: VtopLiveAdapter | null): void {
  activeAdapter = adapter ?? defaultAdapter;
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
 * Connects a user's VTOP / VIT Events Portal account, optionally persists encrypted credentials,
 * and syncs live events into `CampusEvent`.
 */
export async function connectVtopAccount(
  user: UserProfile,
  input: VtopConnectInput
): Promise<VtopConnectResult> {
  pruneExpiredChallenges();
  const prisma = getPrisma();
  const portal: VtopPortalKind = input.portal ?? 'VTOP';

  let pending: PendingChallenge | undefined;
  if (input.challengeId) {
    pending = pendingChallenges.get(input.challengeId);
    if (!pending || pending.userId !== user.id) {
      throw Errors.badRequest('CAPTCHA challenge expired or invalid. Please retry.');
    }
    pendingChallenges.delete(input.challengeId);
  }

  const authResult = await activeAdapter.authenticateAndFetchEvents({
    portal: pending?.portal ?? portal,
    username: pending?.username ?? input.username,
    password: pending?.password || input.password,
    cookies: pending?.cookies,
    csrfToken: pending?.csrfToken,
    captcha: input.captcha,
    playwrightSessionKey: pending?.playwrightSessionKey,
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
  const username = pending?.username ?? input.username.trim();
  const password = pending?.password || input.password;
  const activePortal = pending?.portal ?? portal;

  promotePlaywrightSessionToUser(user.id, authResult.liveSessionKey);

  const cookiePayload = encryptVtopSecret(
    JSON.stringify({ cookies: authResult.cookies, csrfToken: authResult.csrfToken })
  );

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

  const upsertedEvents = await upsertSyncedEvents(authResult.events);

  await dispatchNotification({
    userId: user.id,
    module: 'INTEGRATION',
    eventType: 'VTOP_SYNCED',
    title: 'VTOP Live Portal Connected',
    body: `Synced ${upsertedEvents.length} live event(s) from ${activePortal === 'VTOP' ? 'VTOP' : 'VIT Events Portal'}.`,
    requirementHint: {
      matchesRequirement: true,
      requirementReason: 'Confirmation for VTOP portal connection',
    },
    payload: { portal: activePortal, syncedEventsCount: upsertedEvents.length },
  });

  return {
    status: 'CONNECTED',
    portal: activePortal,
    savedCredentials: saveCredentials,
    syncedEventsCount: upsertedEvents.length,
    events: upsertedEvents.map((e) => ({
      id: e.id,
      title: e.title,
      venue: e.venue,
      startsAt: e.startsAt,
      externalSource: e.externalSource,
    })),
    message:
      upsertedEvents.length > 0
        ? `Connected to ${activePortal} and synced ${upsertedEvents.length} live event(s).`
        : `Connected to ${activePortal}. No new active events were listed on the portal right now.`,
  };
}

/**
 * Syncs live events using the user's active VTOP session cookies or saved encrypted credentials.
 */
export async function syncVtopEventsForUser(user: UserProfile) {
  let cookies: VtopCookie[] | undefined;
  let csrfToken = '';

  if (user.vtopCookiesEncrypted) {
    try {
      const parsed = JSON.parse(decryptVtopSecret(user.vtopCookiesEncrypted)) as {
        cookies: VtopCookie[];
        csrfToken?: string;
      };
      cookies = parsed.cookies;
      csrfToken = parsed.csrfToken ?? '';
    } catch {
      cookies = undefined;
    }
  }

  let password = '';
  if (user.vtopPasswordEncrypted) {
    password = decryptVtopSecret(user.vtopPasswordEncrypted);
  }

  if (!cookies?.length && (!user.vtopUsername || !password)) {
    throw Errors.conflict(
      'VTOP credentials are not connected. Enter your VTOP username and password to fetch live events.'
    );
  }

  const portal = (user.vtopPortal as VtopPortalKind) || 'VTOP';
  const res = await activeAdapter.authenticateAndFetchEvents({
    portal,
    username: user.vtopUsername ?? '',
    password,
    cookies,
    csrfToken,
  });

  if (res.captchaRequired) {
    const challengeId = randomUUID();
    pendingChallenges.set(challengeId, {
      userId: user.id,
      portal,
      username: user.vtopUsername ?? '',
      password,
      saveCredentials: Boolean(user.vtopPasswordEncrypted),
      cookies: res.cookies,
      csrfToken: res.csrfToken,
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

  const prisma = getPrisma();
  await prisma.userProfile.update({
    where: { id: user.id },
    data: {
      vtopCookiesEncrypted: encryptVtopSecret(
        JSON.stringify({ cookies: res.cookies, csrfToken: res.csrfToken })
      ),
      vtopSyncedAt: new Date(),
    },
  });

  const upserted = await upsertSyncedEvents(res.events);
  return {
    status: 'CONNECTED' as const,
    syncedEventsCount: upserted.length,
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
