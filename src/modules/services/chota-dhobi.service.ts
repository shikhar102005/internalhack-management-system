import * as cheerio from 'cheerio';
import jsQR from 'jsqr';
import sharp from 'sharp';
import type { BrowserContext } from 'playwright-core';
import type { UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { decryptVtopSecret, encryptVtopSecret } from '../integration/vtop-crypto.js';
import type { VtopCookie } from '../integration/vtop-live.service.js';
import { openPortalContext } from '../integration/portal-browser.js';

const CHOTA_DHOBI_BASE = 'https://vitvellore.reussis.com';
const CHOTA_DHOBI_LOGIN_URL = `${CHOTA_DHOBI_BASE}/student/login`;
const CHOTA_DHOBI_AUTH_URL = `${CHOTA_DHOBI_BASE}/student/authenticate`;
const CHOTA_DHOBI_QR_IMAGE_ENDPOINT = 'https://api.qrserver.com/v1/create-qr-code/';
const SESSION_EXPIRED = 'LAUNDRY_SESSION_EXPIRED';
const QR_BYTE_LIMIT = 512 * 1024;
const decodeQr = jsQR as unknown as typeof jsQR.default;
let activeQrCaptures = 0;

export async function verifiedLaundryQr(dataUrl: string | null): Promise<string | null> {
  if (!dataUrl || dataUrl.length > QR_BYTE_LIMIT * 1.4) return null;
  const payload = /^data:image\/(?:png|jpeg|webp|gif);base64,([\w+/=]+)$/i.exec(dataUrl)?.[1];
  if (!payload) return null;
  try {
    const input = sharp(Buffer.from(payload, 'base64'), { limitInputPixels: 2_000_000 });
    const metadata = await input.metadata();
    if (!['png', 'jpeg', 'webp', 'gif'].includes(metadata.format ?? '')) return null;
    const png = await input.flatten({ background: '#fff' }).resize({
      width: 640, height: 640, fit: 'inside', withoutEnlargement: true,
    }).png().toBuffer();
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (!decodeQr(new Uint8ClampedArray(data), info.width, info.height)?.data) return null;
    return 'data:image/png;base64,' + png.toString('base64');
  } catch {
    return null;
  }
}

async function readBoundedQrImage(response: Response): Promise<Buffer | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.length;
    if (size > QR_BYTE_LIMIT) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
}

export async function fetchLaundryProviderQrImage(url: URL): Promise<string | null> {
  const endpoint = new URL(CHOTA_DHOBI_QR_IMAGE_ENDPOINT);
  if (url.origin !== endpoint.origin || url.pathname !== endpoint.pathname || url.username || url.password || url.hash) {
    return null;
  }
  const data = url.searchParams.get('data');
  const size = url.searchParams.get('size');
  if (!data || data.length > 2048 || !size || !/^\d{2,3}x\d{2,3}$/.test(size) ||
      [...url.searchParams.keys()].length !== 2) return null;
  endpoint.searchParams.set('size', size);
  endpoint.searchParams.set('data', data);
  const image = await fetch(endpoint, {
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(7_000),
  });
  const type = image.headers.get('content-type')?.split(';')[0];
  if (!image.ok || type !== 'image/png') {
    await image.body?.cancel();
    return null;
  }
  const bytes = await readBoundedQrImage(image);
  return bytes ? verifiedLaundryQr('data:image/png;base64,' + bytes.toString('base64')) : null;
}
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface ChotaDhobiWashRecord {
  id: string;
  slNo?: string;
  orderNo?: string;
  date: string;
  status: string;
  clothesCount?: string;
  qrUrl?: string | null;
  qrImageDataUrl?: string | null;
  remarks?: string;
  rawCells?: string[];
}

export interface ChotaDhobiFormField {
  name: string;
  label: string;
  type: string;
  required?: boolean;
  defaultValue?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface ChotaDhobiDashboard {
  applicationNumber: string;
  studentName?: string;
  hostelRoom?: string;
  washesRemaining?: string;
  totalWashes?: string;
  createdWashCount?: string;
  inProgressCount?: string;
  remainingWashCount?: string;
  planName?: string;
  washFormAction?: string | null;
  createWashUrl?: string | null;
  createdWashUrl?: string | null;
  createWashFields?: ChotaDhobiFormField[];
  inProgress: ChotaDhobiWashRecord[];
  createdWashes: ChotaDhobiWashRecord[];
  washHistory: ChotaDhobiWashRecord[];
  washes: ChotaDhobiWashRecord[];
  capturedAt: string;
}

interface StoredChotaDhobiState {
  applicationNumber: string;
  passwordEncrypted?: string | null;
  cookiesEncrypted?: string | null;
  snapshot?: ChotaDhobiDashboard | null;
  syncedAt?: string | null;
}

export interface ChotaDhobiAdapter {
  loginAndFetch: (opts: {
    applicationNumber: string;
    password: string;
  }) => Promise<{ cookies: VtopCookie[]; dashboard: ChotaDhobiDashboard }>;
  fetchDashboard: (opts: {
    applicationNumber: string;
    cookies: VtopCookie[];
  }) => Promise<{ cookies: VtopCookie[]; dashboard: ChotaDhobiDashboard } | null>;
  fetchQrCode: (opts: {
    cookies: VtopCookie[];
    qrUrl?: string;
    orderNo?: string;
    createdWashUrl?: string | null;
  }) => Promise<{ qrImageDataUrl: string | null; qrText?: string; cookies: VtopCookie[] }>;
  submitWash: (opts: {
    applicationNumber: string;
    cookies: VtopCookie[];
    clothesCount: number;
    washType?: string;
    remarks?: string;
    extraFields?: Record<string, string>;
  }) => Promise<{
    ok: boolean;
    message: string;
    cookies: VtopCookie[];
    dashboard?: ChotaDhobiDashboard;
    createdOrder?: ChotaDhobiWashRecord | null;
  }>;
}

function mergeSetCookies(existing: VtopCookie[], setCookieHeaders: string[]): VtopCookie[] {
  const map = new Map<string, VtopCookie>();
  for (const c of existing) map.set(c.name, c);
  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(';');
    if (!pair) continue;
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    map.set(name, { name, value, domain: 'vitvellore.reussis.com', path: '/' });
  }
  return Array.from(map.values());
}

function cookiesToHeader(cookies: VtopCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

function isChotaDhobiPortalUrl(value: string): boolean {
  const url = URL.parse(value);
  return Boolean(url && url.origin === CHOTA_DHOBI_BASE && !url.username && !url.password);
}

async function fetchChotaDhobiWithJar(
  url: string,
  init: RequestInit & { cookies: VtopCookie[]; referer?: string; origin?: string }
): Promise<{ status: number; url: string; html: string; cookies: VtopCookie[]; contentType: string; buffer?: Buffer }> {
  let jar = [...init.cookies];
  let currentUrl = url;
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;
  const timeout = AbortSignal.timeout(12_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

  for (let hop = 0; hop < 6; hop += 1) {
    if (!isChotaDhobiPortalUrl(currentUrl)) {
      throw Errors.badRequest('The laundry portal URL is outside the configured origin.');
    }
    const headers: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/png,image/webp,*/*;q=0.8',
      ...(init.origin ? { Origin: init.origin } : {}),
      ...(init.referer ? { Referer: init.referer } : {}),
      ...(init.headers as Record<string, string> | undefined),
      ...(jar.length ? { Cookie: cookiesToHeader(jar) } : {}),
    };

    const res = await fetch(currentUrl, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal,
    }).catch(() => {
      throw Errors.serviceUnavailable(method === 'POST'
        ? 'Chota Dhobi did not confirm the operation. Check your orders before submitting again.'
        : 'Chota Dhobi is temporarily unreachable. Please try again shortly.');
    });

    jar = mergeSetCookies(jar, res.headers.getSetCookie?.() ?? []);
    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      currentUrl = new URL(location, currentUrl).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }

    const contentType = res.headers.get('content-type') ?? 'text/html';
    if (contentType.startsWith('image/')) {
      const buffer = await readBoundedQrImage(res);
      return { status: res.status, url: currentUrl, html: '', cookies: jar, contentType, buffer };
    }

    const html = await res.text();
    return { status: res.status, url: currentUrl, html, cookies: jar, contentType };
  }

  throw Errors.serviceUnavailable('Chota Dhobi portal exceeded redirect limit.');
}

function extractQrUrlFromCell($: cheerio.CheerioAPI, cell: ReturnType<cheerio.CheerioAPI>, baseUrl: string): string | null {
  const href = cell.find('a[href]').first().attr('href')?.trim();
  if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
    try {
      return new URL(href, baseUrl).toString();
    } catch {
      return href;
    }
  }
  const onclick = cell.find('[onclick]').first().attr('onclick') ?? '';
  const urlMatch = onclick.match(/['"]((?:https?:\/\/|\/)[^'"]+)['"]/);
  if (urlMatch?.[1]) {
    try {
      return new URL(urlMatch[1], baseUrl).toString();
    } catch {
      return urlMatch[1];
    }
  }
  const dataUrl = cell.find('[data-url], [data-href], [data-qr]').first().attr('data-url') ??
    cell.find('[data-href]').first().attr('data-href') ??
    cell.find('[data-qr]').first().attr('data-qr');
  if (dataUrl) {
    try {
      return new URL(dataUrl, baseUrl).toString();
    } catch {
      return dataUrl;
    }
  }
  const imgSrc = cell.find('img[src]').first().attr('src')?.trim();
  if (imgSrc) {
    if (imgSrc.startsWith('data:')) return imgSrc;
    try {
      return new URL(imgSrc, baseUrl).toString();
    } catch {
      return imgSrc;
    }
  }
  return null;
}

function parseTableRecords(html: string, defaultStatus: string, baseUrl = CHOTA_DHOBI_BASE): ChotaDhobiWashRecord[] {
  const $ = cheerio.load(html);
  const rows: ChotaDhobiWashRecord[] = [];

  const headerRow = $('table thead tr').first().length ? $('table thead tr').first() : $('table tr').has('th').first();
  const headers = headerRow
    .find('th, td')
    .map((_, th) => $(th).text().replace(/\s+/g, ' ').trim().toLowerCase())
    .get();

  $('table').each((_, tableEl) => {
    const localHeaders = $(tableEl)
      .find('thead th, thead td')
      .map((__, th) => $(th).text().replace(/\s+/g, ' ').trim().toLowerCase())
      .get();
    const activeHeaders = localHeaders.length > 0 ? localHeaders : headers;

    const idxSl = activeHeaders.findIndex((h) => /sl|s\.?\s*no|#/.test(h));
    const idxOrder = activeHeaders.findIndex((h) => /order/.test(h));
    const idxClothes = activeHeaders.findIndex((h) => /cloth|qty|item/.test(h));
    const idxStatus = activeHeaders.findIndex((h) => /status|state/.test(h));
    const idxQr = activeHeaders.findIndex((h) => /qr/.test(h));
    const idxDate = activeHeaders.findIndex((h) => /date|time/.test(h));

    const rowNodes = $(tableEl).find('tbody tr').length ? $(tableEl).find('tbody tr') : $(tableEl).find('tr');
    rowNodes
      .each((idx, tr) => {
        if ($(tr).find('th').length > 0) return;
        const tds = $(tr).find('td');
        const cells = tds.map((__, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
        if (cells.length === 0) return;
        if (cells.length === 1 && /no\s*(?:data|washes|records|orders|found)/i.test(cells[0] ?? '')) return;

        // Chota Dhobi My Wash Orders exact 6-column fallback:
        // [0] Sl. No | [1] Order No | [2] Clothes | [3] Status | [4] QR Code | [5] Date
        const isSixCol = cells.length >= 6 && idxOrder === -1;
        const slNo = idxSl >= 0 ? cells[idxSl] : isSixCol ? cells[0] : String(rows.length + 1);
        const orderNo =
          idxOrder >= 0
            ? cells[idxOrder]
            : isSixCol
              ? cells[1]
              : cells.find((c) => /^\d{4,10}$/.test(c));
        const clothesCount =
          idxClothes >= 0
            ? cells[idxClothes]
            : isSixCol
              ? cells[2]
              : cells.find((c, i) => i > 0 && /^\d{1,3}$/.test(c) && c !== slNo && c !== orderNo);
        const status =
          (idxStatus >= 0 ? cells[idxStatus] : isSixCol ? cells[3] : undefined) ||
          cells.find((c) => /order_created|dispatched|pending|ready|completed|delivered|washed|processing|cancelled|in progress|created/i.test(c)) ||
          defaultStatus;
        const date =
          (idxDate >= 0 ? cells[idxDate] : isSixCol ? cells[5] : undefined) ||
          cells.find((c) => /\d{2}[-/]\d{2}[-/]\d{2,4}/.test(c)) ||
          cells[cells.length - 1] ||
          'Recent';

        let qrUrl: string | null = null;
        if (idxQr >= 0) {
          qrUrl = extractQrUrlFromCell($, tds.eq(idxQr), baseUrl);
        } else if (isSixCol) {
          qrUrl = extractQrUrlFromCell($, tds.eq(4), baseUrl);
        } else {
          tds.each((__, td) => {
            if (!qrUrl && /qr/i.test($(td).text() + ($(td).html() ?? ''))) {
              qrUrl = extractQrUrlFromCell($, $(td), baseUrl);
            }
          });
        }

        const qrImageDataUrl = null;
        rows.push({
          id: orderNo ? `order-${orderNo}` : `wash-${rows.length + 1}`,
          slNo,
          orderNo,
          date,
          status,
          clothesCount,
          qrUrl,
          qrImageDataUrl,
          remarks: cells.filter(Boolean).join(' · ').slice(0, 140) || undefined,
          rawCells: cells,
        });
      });
  });

  return rows.slice(0, 100);
}

function parseCreateWashFormFields(html: string): { action: string | null; fields: ChotaDhobiFormField[] } {
  const $ = cheerio.load(html);
  const form =
    $('form[action*="wash" i], form[action*="order" i], form[action*="create" i], form[action*="book" i]')
      .first()
      .length > 0
      ? $('form[action*="wash" i], form[action*="order" i], form[action*="create" i], form[action*="book" i]').first()
      : $('form').not('[action*="logout" i]').first();

  if (!form.length) return { action: null, fields: [] };

  const action = form.attr('action') ?? null;
  const fields: ChotaDhobiFormField[] = [];

  form.find('input, select, textarea').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const type = ($(el).attr('type') ?? (tag === 'select' ? 'select' : tag)).toLowerCase();
    const name = $(el).attr('name')?.trim();
    if (!name || type === 'hidden' || type === 'submit' || type === 'button') return;

    const id = $(el).attr('id');
    const explicitLabel = id ? form.find(`label[for="${id}"]`).first().text().trim() : '';
    const parentLabel = $(el).closest('label, .form-group, div').find('label').first().text().trim();
    const label = explicitLabel || parentLabel || $(el).attr('placeholder') || name;

    const options =
      tag === 'select'
        ? $(el)
            .find('option')
            .map((__, opt) => ({
              value: $(opt).attr('value') ?? $(opt).text().trim(),
              label: $(opt).text().trim(),
            }))
            .get()
            .filter((o) => o.value !== '' || !/select/i.test(o.label))
        : undefined;

    fields.push({
      name,
      label: label.replace(/\s+/g, ' ').trim(),
      type,
      required: Boolean($(el).attr('required')),
      defaultValue: $(el).attr('value') ?? undefined,
      options,
    });
  });

  return { action, fields };
}

function discoverSidebarLinks(html: string, baseUrl: string) {
  const $ = cheerio.load(html);
  const links: {
    createWashUrl: string | null;
    inProgressUrl: string | null;
    createdWashUrl: string | null;
    washHistoryUrl: string | null;
  } = {
    createWashUrl: null,
    inProgressUrl: null,
    createdWashUrl: null,
    washHistoryUrl: null,
  };

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim().toLowerCase();
    let abs: string;
    try {
      abs = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    if (/create\s*wash/i.test(text) && !links.createWashUrl) links.createWashUrl = abs;
    else if (/in\s*progress/i.test(text) && !links.inProgressUrl) links.inProgressUrl = abs;
    else if (/created\s*wash/i.test(text) && !links.createdWashUrl) links.createdWashUrl = abs;
    else if (/wash\s*history|history/i.test(text) && !links.washHistoryUrl) links.washHistoryUrl = abs;
  });

  return links;
}

async function extractQrFromResponse(
  html: string,
  baseUrl: string,
  cookies: VtopCookie[]
): Promise<{ qrImageDataUrl: string | null; qrText?: string }> {
  const $ = cheerio.load(html);
  const images = $('img[src^="data:image"], img[src*="qr" i], img[alt*="qr" i], .qr img, #qr img').toArray();
  for (const image of images.slice(0, 4)) {
    const imgSrc = $(image).attr('src')?.trim();
    if (!imgSrc) continue;
    if (imgSrc.startsWith('data:image/')) {
      const qrImageDataUrl = await verifiedLaundryQr(imgSrc);
      if (qrImageDataUrl) return { qrImageDataUrl };
      continue;
    }
    try {
      const absImg = new URL(imgSrc, baseUrl);
      if (!isChotaDhobiPortalUrl(absImg.href)) {
        // Chota Dhobi's order confirmation embeds its QR image from this service.
        const qrImageDataUrl = await fetchLaundryProviderQrImage(absImg);
        if (qrImageDataUrl) return { qrImageDataUrl };
        continue;
      }
      const imgRes = await fetchChotaDhobiWithJar(absImg.href, { method: 'GET', cookies });
      if (imgRes.status === 200 && imgRes.buffer) {
        const qrImageDataUrl = await verifiedLaundryQr(`data:${imgRes.contentType};base64,${imgRes.buffer.toString('base64')}`);
        if (qrImageDataUrl) return { qrImageDataUrl };
      }
    } catch {
      // Try the next portal image or use the browser view.
    }
  }

  return { qrImageDataUrl: null };
}

export function parseChotaDhobiDashboardHtml(
  html: string,
  applicationNumber: string
): ChotaDhobiDashboard {
  const $ = cheerio.load(html);
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();

  const studentName =
    $('header, .navbar, .topbar, .user-name, .student-name, .profile-name, h1, h2, h3, h4')
      .filter((_, el) => {
        const t = $(el).text().trim();
        return t.length >= 3 && t.length <= 50 && !/chota\s*dhobi|dashboard|washes|history|created|in progress|remaining|logout/i.test(t);
      })
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim() || undefined;

  const createdMatch = bodyText.match(/Created\s*Wash\s*[:-]?\s*(\d+)/i);
  const inProgressMatch = bodyText.match(/In\s*Progress\s*[:-]?\s*(\d+)/i);
  const remainingCardMatch =
    bodyText.match(/Remaining\s*Wash(?:es)?\s*[:-]?\s*(\d+)/i) ??
    bodyText.match(/(?:remaining|balance|left|available)\s*(?:washes|cycles|credits)?\s*[:-]?\s*(\d+)/i) ??
    bodyText.match(/(\d+)\s*(?:washes?\s*(?:left|remaining|available))/i);

  const totalMatch = bodyText.match(/(?:total|allowed|plan)\s*(?:washes|cycles)?\s*[:-]?\s*(\d+)/i);
  const roomMatch = bodyText.match(/(?:room|hostel|block)\s*[:-]?\s*([A-Z]{1,4}[-\s]?\d{1,4}[A-Z]?)/i);
  const planMatch = bodyText.match(/(?:plan|package)\s*[:-]\s*([A-Za-z0-9\s-]{3,40})/i);

  const washes = parseTableRecords(html, 'Recorded');
  const formInfo = parseCreateWashFormFields(html);
  const sidebar = discoverSidebarLinks(html, CHOTA_DHOBI_BASE);

  return {
    applicationNumber: applicationNumber.toUpperCase(),
    studentName,
    hostelRoom: roomMatch?.[1],
    washesRemaining: remainingCardMatch?.[1],
    remainingWashCount: remainingCardMatch?.[1],
    createdWashCount: createdMatch?.[1],
    inProgressCount: inProgressMatch?.[1],
    totalWashes: totalMatch?.[1],
    planName: planMatch?.[1]?.trim(),
    washFormAction: formInfo.action,
    createWashUrl: sidebar.createWashUrl,
    createWashFields: formInfo.fields,
    inProgress: [],
    createdWashes: [],
    washHistory: washes,
    washes,
    capturedAt: new Date().toISOString(),
  };
}

async function hydrateAllChotaDhobiSections(
  dashHtml: string,
  dashUrl: string,
  applicationNumber: string,
  initialCookies: VtopCookie[]
): Promise<{ cookies: VtopCookie[]; dashboard: ChotaDhobiDashboard }> {
  const base = parseChotaDhobiDashboardHtml(dashHtml, applicationNumber);
  const links = discoverSidebarLinks(dashHtml, dashUrl);
  const jar = [...initialCookies];

  const fetchSection = async (url: string | null) => {
    if (!url) return null;
    const res = await fetchChotaDhobiWithJar(url, { method: 'GET', cookies: jar }).catch(() => null);
    if (!res || res.url.includes('/student/login')) return null;
    for (const c of res.cookies) {
      const idx = jar.findIndex((x) => x.name === c.name);
      if (idx >= 0) jar[idx] = c;
      else jar.push(c);
    }
    return { html: res.html, url: res.url };
  };

  const [createSec, inProgSec, createdSec, historySec] = await Promise.all([
    fetchSection(links.createWashUrl),
    fetchSection(links.inProgressUrl),
    fetchSection(links.createdWashUrl),
    fetchSection(links.washHistoryUrl),
  ]);

  if (createSec) {
    const formInfo = parseCreateWashFormFields(createSec.html);
    if (formInfo.action) base.washFormAction = formInfo.action;
    if (formInfo.fields.length) base.createWashFields = formInfo.fields;
    base.createWashUrl = links.createWashUrl;
  }

  base.createdWashUrl = links.createdWashUrl;

  const fetchPagedRecords = async (
    sec: { html: string; url: string } | null,
    defaultStatus: string
  ): Promise<ChotaDhobiWashRecord[]> => {
    if (!sec) return [];
    const seenIds = new Set<string>();
    const all: ChotaDhobiWashRecord[] = [];
    const addRows = (rows: ChotaDhobiWashRecord[]) => {
      for (const r of rows) {
        const key = r.orderNo ? `order-${r.orderNo}` : `${r.slNo}-${r.date}-${r.clothesCount}`;
        if (!seenIds.has(key)) {
          seenIds.add(key);
          all.push(r);
        }
      }
    };

    addRows(parseTableRecords(sec.html, defaultStatus, sec.url));

    // Fetch any additional pagination pages linked in the table footer
    const $p = cheerio.load(sec.html);
    const pageUrls = new Set<string>();
    $p('.pagination a[href], .dataTables_paginate a[href], a.page-link[href]').each((_, el) => {
      const href = $p(el).attr('href')?.trim();
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
      try {
        const abs = new URL(href, sec.url).toString();
        if (abs !== sec.url) pageUrls.add(abs);
      } catch {
        // Ignore malformed pagination href
      }
    });

    if (pageUrls.size > 0) {
      const extraPages = await Promise.all(
        Array.from(pageUrls).slice(0, 10).map((u) => fetchSection(u))
      );
      for (const extra of extraPages) {
        if (extra) addRows(parseTableRecords(extra.html, defaultStatus, extra.url));
      }
    }

    return all;
  };

  const [inProgress, createdWashes, parsedHistory] = await Promise.all([
    fetchPagedRecords(inProgSec, 'In Progress'),
    fetchPagedRecords(createdSec, 'Order_created'),
    fetchPagedRecords(historySec, 'Dispatched'),
  ]);

  base.inProgress = inProgress;
  base.createdWashes = createdWashes;
  if (parsedHistory.length > 0) {
    base.washHistory = parsedHistory;
    base.washes = parsedHistory;
  }

  return { cookies: jar, dashboard: base };
}

const defaultChotaDhobiAdapter: ChotaDhobiAdapter = {
  async loginAndFetch({ applicationNumber, password }) {
    const loginPage = await fetchChotaDhobiWithJar(CHOTA_DHOBI_LOGIN_URL, {
      method: 'GET',
      cookies: [],
    });
    const $login = cheerio.load(loginPage.html);
    const csrf = $login('input[name="csrf_test_name"]').val()?.toString() ?? '';

    const authRes = await fetchChotaDhobiWithJar(CHOTA_DHOBI_AUTH_URL, {
      method: 'POST',
      cookies: loginPage.cookies,
      origin: CHOTA_DHOBI_BASE,
      referer: CHOTA_DHOBI_LOGIN_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...(csrf ? { csrf_test_name: csrf } : {}),
        application_number: applicationNumber.trim().toUpperCase(),
        password,
      }),
    });

    if (
      authRes.url.includes('/student/login') ||
      /name=["']application_number["']/i.test(authRes.html)
    ) {
      const $err = cheerio.load(authRes.html);
      const errMsg =
        $err('.alert-danger, .text-danger, .error').first().text().replace(/\s+/g, ' ').trim() ||
        'Chota Dhobi rejected your Roll Number or Admission Number.';
      throw Errors.badRequest(errMsg);
    }

    return await hydrateAllChotaDhobiSections(
      authRes.html,
      authRes.url,
      applicationNumber,
      authRes.cookies
    );
  },

  async fetchDashboard({ applicationNumber, cookies }) {
    for (const path of ['/student/dashboard', '/student/home', '/student']) {
      const res = await fetchChotaDhobiWithJar(`${CHOTA_DHOBI_BASE}${path}`, {
        method: 'GET',
        cookies,
      }).catch(() => null);
      if (!res) continue;
      if (res.url.includes('/student/login') || /name=["']application_number["']/i.test(res.html)) {
        return null;
      }
      if (res.status >= 200 && res.status < 400 && res.html.length > 100) {
        return await hydrateAllChotaDhobiSections(
          res.html,
          res.url,
          applicationNumber,
          res.cookies
        );
      }
    }
    return null;
  },

  async fetchQrCode({ cookies, qrUrl, orderNo, createdWashUrl }) {
    const target =
      qrUrl ||
      (orderNo ? `${CHOTA_DHOBI_BASE}/student/view_qr/${encodeURIComponent(orderNo)}` : null);

    if (target) {
      const res = await fetchChotaDhobiWithJar(target, { method: 'GET', cookies }).catch(() => null);
      const directImage = res?.status === 200 && res.buffer
        ? await verifiedLaundryQr(`data:${res.contentType};base64,${res.buffer.toString('base64')}`) : null;
      if (directImage && res) {
        return {
          qrImageDataUrl: directImage,
          cookies: res.cookies,
        };
      }
      if (res?.html && res.status < 400 && !res.url.includes('/student/login')) {
        const extracted = await extractQrFromResponse(res.html, res.url, res.cookies);
        if (extracted.qrImageDataUrl) {
          return {
            qrImageDataUrl: extracted.qrImageDataUrl,
            qrText: extracted.qrText ?? orderNo,
            cookies: res.cookies,
          };
        }
      }
    }

    if (orderNo && activeQrCaptures < 2) {
      activeQrCaptures += 1;
      let context: BrowserContext | undefined;
      try {
        context = await openPortalContext({ userAgent: BROWSER_UA, serviceWorkers: 'block' });
        await context.route('**/*', (route) =>
          isChotaDhobiPortalUrl(route.request().url()) ? route.continue() : route.abort()
        );
        await context.addCookies(cookies.map(({ name, value, path }) => ({
          name, value, domain: 'vitvellore.reussis.com', path: path || '/',
        })));
        const page = await context.newPage();
        page.setDefaultTimeout(5_000);
        const pageToOpen = createdWashUrl || target;
        if (pageToOpen && isChotaDhobiPortalUrl(pageToOpen)) {
          await page.goto(pageToOpen, { waitUntil: 'domcontentloaded', timeout: 8_000 });
          const orderCell = page.getByRole('cell', { name: orderNo, exact: true });
          const action = page.getByRole('row').filter({ has: orderCell })
            .getByText('View QR', { exact: true }).first();
          if (await action.count()) await action.click();
          const candidates = page.locator(
            '.modal.show canvas:visible, .modal.in canvas:visible, .modal.show img:visible, .modal.in img:visible, ' +
            '[role="dialog"]:visible canvas:visible, [role="dialog"]:visible img:visible, ' +
            '[id*="qrcode" i]:visible canvas:visible, [id*="qrcode" i]:visible img:visible, ' +
            '.modal.show svg:visible, [role="dialog"]:visible svg:visible'
          );
          await candidates.first().waitFor({ timeout: 4_000 }).catch(() => undefined);
          for (const image of (await candidates.all()).slice(0, 6)) {
            const box = await image.boundingBox();
            if (!box || box.width < 40 || box.height < 40 || box.width > 900 || box.height > 900) continue;
            const screenshot = await image.screenshot({ timeout: 1_500 }).catch(() => null);
            if (!screenshot) continue;
            const qrImageDataUrl = await verifiedLaundryQr('data:image/png;base64,' + screenshot.toString('base64'));
            if (qrImageDataUrl) return { qrImageDataUrl, cookies };
          }
        }
      } catch {
        // Leave the order available when the provider QR cannot be read.
      } finally {
        await context?.close().catch(() => undefined);
        activeQrCaptures -= 1;
      }
    }
    return { qrImageDataUrl: null, qrText: orderNo, cookies };
  },

  async submitWash({ applicationNumber, cookies, clothesCount, washType, remarks, extraFields }) {
    const dash = await defaultChotaDhobiAdapter.fetchDashboard({ applicationNumber, cookies });
    if (!dash) {
      throw new AppError(409, SESSION_EXPIRED, 'Your Chota Dhobi session expired. Please reconnect your laundry account.');
    }

    const formPageUrl = dash.dashboard.createWashUrl || `${CHOTA_DHOBI_BASE}/student/dashboard`;
    const formPage = await fetchChotaDhobiWithJar(formPageUrl, {
      method: 'GET',
      cookies: dash.cookies,
    });
    const $ = cheerio.load(formPage.html);
    const csrf = $('input[name="csrf_test_name"]').first().val()?.toString() ?? '';
    const formInfo = parseCreateWashFormFields(formPage.html);
    const actionPath = formInfo.action ?? dash.dashboard.washFormAction;

    if (!actionPath) {
      return {
        ok: false,
        message:
          'Chota Dhobi dashboard connected, but no online wash booking form was found on Create Wash.',
        cookies: formPage.cookies,
        dashboard: dash.dashboard,
        createdOrder: null,
      };
    }

    const targetUrl = new URL(actionPath, formPage.url).toString();
    const params = new URLSearchParams();
    if (csrf) params.set('csrf_test_name', csrf);

    for (const f of formInfo.fields) {
      if (extraFields && extraFields[f.name] !== undefined) {
        params.set(f.name, extraFields[f.name]!);
      } else if (/cloth|count|qty|quantity|item/i.test(`${f.name} ${f.label}`)) {
        params.set(f.name, String(clothesCount));
      } else if (/type|service|mode/i.test(`${f.name} ${f.label}`) && washType) {
        params.set(f.name, washType);
      } else if (/remark|note|desc|comment/i.test(`${f.name} ${f.label}`) && remarks) {
        params.set(f.name, remarks);
      } else if (f.defaultValue) {
        params.set(f.name, f.defaultValue);
      }
    }
    if (!params.has('clothes_count')) params.set('clothes_count', String(clothesCount));
    if (washType && !params.has('wash_type')) params.set('wash_type', washType);
    if (remarks && !params.has('remarks')) params.set('remarks', remarks);

    const submitRes = await fetchChotaDhobiWithJar(targetUrl, {
      method: 'POST',
      cookies: formPage.cookies,
      origin: CHOTA_DHOBI_BASE,
      referer: formPage.url,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });

    const $out = cheerio.load(submitRes.html);
    const alertMsg =
      $out('.alert-success, .alert-info, .alert-danger, .text-success, .text-danger')
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim() || `Wash request for ${clothesCount} item(s) submitted to Chota Dhobi.`;

    const ok = !/error|failed|invalid|insufficient/i.test(alertMsg);
    const inlineQr = await extractQrFromResponse(submitRes.html, submitRes.url, submitRes.cookies);

    const refreshed =
      (await defaultChotaDhobiAdapter.fetchDashboard({
        applicationNumber,
        cookies: submitRes.cookies,
      }).catch(() => null)) ?? null;

    const latestCreated = refreshed?.dashboard.createdWashes?.[0] ?? null;
    let qrImageDataUrl = inlineQr.qrImageDataUrl ?? latestCreated?.qrImageDataUrl ?? null;
    if (!qrImageDataUrl && (latestCreated?.qrUrl || latestCreated?.orderNo || refreshed?.dashboard.createdWashUrl)) {
      const qrFetched = await defaultChotaDhobiAdapter
        .fetchQrCode({
          cookies: refreshed?.cookies ?? submitRes.cookies,
          qrUrl: latestCreated?.qrUrl ?? undefined,
          orderNo: latestCreated?.orderNo ?? undefined,
          createdWashUrl: refreshed?.dashboard.createdWashUrl ?? undefined,
        })
        .catch(() => null);
      qrImageDataUrl = qrFetched?.qrImageDataUrl ?? null;
    }

    const createdOrder: ChotaDhobiWashRecord | null = latestCreated
      ? { ...latestCreated, qrImageDataUrl }
      : ok
        ? {
            id: `order-${Date.now()}`,
            slNo: '1',
            orderNo: inlineQr.qrText ?? undefined,
            clothesCount: String(clothesCount),
            status: 'Order_created',
            date: new Date().toLocaleDateString('en-GB').replace(/\//g, '-'),
            qrImageDataUrl,
          }
        : null;

    return {
      ok,
      message: alertMsg,
      cookies: refreshed?.cookies ?? submitRes.cookies,
      dashboard: refreshed?.dashboard ?? parseChotaDhobiDashboardHtml(submitRes.html, applicationNumber),
      createdOrder,
    };
  },
};

let activeChotaDhobiAdapter: ChotaDhobiAdapter = defaultChotaDhobiAdapter;

export function setChotaDhobiAdapterForTest(adapter: ChotaDhobiAdapter | null): void {
  activeChotaDhobiAdapter = adapter ?? defaultChotaDhobiAdapter;
}

function readStoredChotaDhobi(user: UserProfile): StoredChotaDhobiState | null {
  const data = (user.autofillData ?? {}) as Record<string, unknown>;
  const raw = data.chotaDhobi;
  if (!raw || typeof raw !== 'object') return null;
  const state = raw as Partial<StoredChotaDhobiState>;
  if (!state.applicationNumber) return null;
  return state as StoredChotaDhobiState;
}

async function saveStoredChotaDhobi(user: UserProfile, next: StoredChotaDhobiState | null) {
  const prisma = getPrisma();
  const existing = ((user.autofillData ?? {}) as Record<string, unknown>) || {};
  const updatedData = { ...existing };
  if (next === null) {
    delete updatedData.chotaDhobi;
  } else {
    updatedData.chotaDhobi = next;
  }
  await prisma.userProfile.update({
    where: { id: user.id },
    data: { autofillData: updatedData as object },
  });
}

function decryptCookies(encrypted?: string | null): VtopCookie[] {
  if (!encrypted) return [];
  try {
    const parsed = JSON.parse(decryptVtopSecret(encrypted)) as VtopCookie[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readLaundryPassword(encrypted: string): string {
  try {
    return decryptVtopSecret(encrypted);
  } catch {
    throw new AppError(409, SESSION_EXPIRED, 'Your saved Chota Dhobi connection expired. Reconnect with your laundry credentials.');
  }
}

export async function getChotaDhobiForUser(user: UserProfile, refresh = false) {
  const stored = readStoredChotaDhobi(user);
  if (!stored) {
    return {
      connected: false,
      savedCredentials: false,
      applicationNumber: user.regNo ?? null,
      syncedAt: null,
      dashboard: null,
    };
  }

  let dashboard = stored.snapshot ?? null;
  let syncedAt = stored.syncedAt ?? null;
  let cookies = decryptCookies(stored.cookiesEncrypted);

  const needsRehydration = Boolean(
    dashboard &&
      ((dashboard.washes?.length > 0 && !dashboard.washes[0]?.orderNo) ||
        (dashboard.createdWashes?.length > 0 && !dashboard.createdWashes[0]?.orderNo))
  );

  if (refresh || needsRehydration) {
    let live = cookies.length
      ? await activeChotaDhobiAdapter.fetchDashboard({
          applicationNumber: stored.applicationNumber,
          cookies,
        })
      : null;

    if (!live && stored.passwordEncrypted) {
      const password = readLaundryPassword(stored.passwordEncrypted);
      live = await activeChotaDhobiAdapter.loginAndFetch({
        applicationNumber: stored.applicationNumber,
        password,
      });
    } else if (!live) {
      throw new AppError(409, SESSION_EXPIRED, 'Your Chota Dhobi session expired. Please reconnect your laundry account.');
    }

    if (live) {
      cookies = live.cookies;
      dashboard = live.dashboard;
      syncedAt = new Date().toISOString();
      await saveStoredChotaDhobi(user, {
        ...stored,
        cookiesEncrypted: encryptVtopSecret(JSON.stringify(cookies)),
        snapshot: dashboard,
        syncedAt,
      });
    }
  }

  return {
    connected: true,
    savedCredentials: Boolean(stored.passwordEncrypted),
    applicationNumber: stored.applicationNumber,
    syncedAt,
    dashboard,
  };
}

export async function connectChotaDhobiForUser(
  user: UserProfile,
  input: { applicationNumber: string; password: string; saveCredentials: boolean }
) {
  const result = await activeChotaDhobiAdapter.loginAndFetch({
    applicationNumber: input.applicationNumber,
    password: input.password,
  });
  const syncedAt = new Date().toISOString();

  await saveStoredChotaDhobi(user, {
    applicationNumber: input.applicationNumber.trim().toUpperCase(),
    passwordEncrypted: input.saveCredentials ? encryptVtopSecret(input.password) : null,
    cookiesEncrypted: encryptVtopSecret(JSON.stringify(result.cookies)),
    snapshot: result.dashboard,
    syncedAt,
  });

  await dispatchNotification({
    userId: user.id,
    module: 'SERVICES',
    eventType: 'CHOTA_DHOBI_CONNECTED',
    title: 'Chota Dhobi Connected',
    body: `Synced Chota Dhobi account ${input.applicationNumber.trim().toUpperCase()}.`,
  });

  return {
    connected: true,
    savedCredentials: input.saveCredentials,
    applicationNumber: input.applicationNumber.trim().toUpperCase(),
    syncedAt,
    dashboard: result.dashboard,
  };
}

export async function getChotaDhobiQrForUser(
  user: UserProfile,
  input: { qrUrl?: string; orderNo?: string }
) {
  if (input.qrUrl && !isChotaDhobiPortalUrl(input.qrUrl)) {
    throw Errors.badRequest('The laundry QR URL must belong to the configured portal.');
  }
  const stored = readStoredChotaDhobi(user);
  if (!stored) {
    throw Errors.conflict('Connect your Chota Dhobi account first.');
  }
  const order = [
    ...(stored.snapshot?.createdWashes ?? []), ...(stored.snapshot?.inProgress ?? []),
    ...(stored.snapshot?.washHistory ?? []), ...(stored.snapshot?.washes ?? []),
  ].find((wash) => wash.orderNo && wash.orderNo === input.orderNo);
  if (!order?.orderNo) throw Errors.notFound('Wash order in your current laundry snapshot');
  const qrUrl = order.qrUrl && isChotaDhobiPortalUrl(order.qrUrl) ? order.qrUrl : undefined;

  let cookies = decryptCookies(stored.cookiesEncrypted);
  const hadCookies = cookies.length > 0;
  if (!hadCookies && stored.passwordEncrypted) {
    const login = await activeChotaDhobiAdapter.loginAndFetch({
      applicationNumber: stored.applicationNumber,
      password: readLaundryPassword(stored.passwordEncrypted),
    });
    cookies = login.cookies;
  }

  let res = await activeChotaDhobiAdapter.fetchQrCode({
    cookies,
    qrUrl,
    orderNo: order.orderNo,
    createdWashUrl: stored.snapshot?.createdWashUrl ?? undefined,
  });

  if (hadCookies && !res.qrImageDataUrl && stored.passwordEncrypted) {
    const login = await activeChotaDhobiAdapter.loginAndFetch({
      applicationNumber: stored.applicationNumber,
      password: readLaundryPassword(stored.passwordEncrypted),
    });
    res = await activeChotaDhobiAdapter.fetchQrCode({
      cookies: login.cookies,
      qrUrl,
      orderNo: order.orderNo,
      createdWashUrl: login.dashboard.createdWashUrl ?? stored.snapshot?.createdWashUrl ?? undefined,
    });
  }
  return {
    orderNo: input.orderNo ?? null,
    qrImageDataUrl: res.qrImageDataUrl,
    qrText: res.qrText ?? input.orderNo ?? null,
  };
}

export async function submitChotaDhobiWashForUser(
  user: UserProfile,
  input: { clothesCount: number; washType?: string; remarks?: string; extraFields?: Record<string, string> }
) {
  const stored = readStoredChotaDhobi(user);
  if (!stored) {
    throw Errors.conflict('Connect your Chota Dhobi account first.');
  }

  let cookies = decryptCookies(stored.cookiesEncrypted);
  if (!cookies.length && stored.passwordEncrypted) {
    const login = await activeChotaDhobiAdapter.loginAndFetch({
      applicationNumber: stored.applicationNumber,
      password: readLaundryPassword(stored.passwordEncrypted),
    });
    cookies = login.cookies;
  }

  let res: Awaited<ReturnType<ChotaDhobiAdapter['submitWash']>>;
  try {
    res = await activeChotaDhobiAdapter.submitWash({
      applicationNumber: stored.applicationNumber,
      cookies,
      ...input,
    });
  } catch (err) {
    if (err instanceof AppError && err.code === SESSION_EXPIRED && stored.passwordEncrypted) {
      const login = await activeChotaDhobiAdapter.loginAndFetch({
        applicationNumber: stored.applicationNumber,
        password: readLaundryPassword(stored.passwordEncrypted),
      });
      res = await activeChotaDhobiAdapter.submitWash({
        applicationNumber: stored.applicationNumber,
        cookies: login.cookies,
        ...input,
      });
    } else {
      throw err;
    }
  }

  const syncedAt = new Date().toISOString();
  await saveStoredChotaDhobi(user, {
    ...stored,
    cookiesEncrypted: encryptVtopSecret(JSON.stringify(res.cookies)),
    snapshot: res.dashboard ?? stored.snapshot,
    syncedAt,
  });

  await dispatchNotification({
    userId: user.id,
    module: 'SERVICES',
    eventType: 'CHOTA_DHOBI_WASH',
    title: res.ok ? 'Chota Dhobi Wash Submitted' : 'Chota Dhobi Wash Notice',
    body: res.message,
  });

  return {
    ok: res.ok,
    message: res.message,
    dashboard: res.dashboard ?? stored.snapshot ?? null,
    createdOrder: res.createdOrder ?? null,
    syncedAt,
  };
}

export async function disconnectChotaDhobiForUser(user: UserProfile) {
  await saveStoredChotaDhobi(user, null);
  return { cleared: true };
}
