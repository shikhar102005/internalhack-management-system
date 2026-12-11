import { chromium, type Browser } from 'playwright-core';
import type { TransportFare } from '../../../shared/transport.js';

export const RAPIDO_URL = 'https://www.rapido.bike/';
const bookingOrigin = 'https://m.rapido.bike';
const serviceCard = '.eta-wrapper .card-wrap:visible';
let activeReadCount = 0;

function rapidoTripUrl(pickup: string, drop: string) {
  // Follow the same public route link as the form on rapido.bike.
  if ([pickup, drop].some((label) => label.length < 4 || /^\.+$/.test(label))) return RAPIDO_URL;
  return bookingOrigin + '/unup-home/seo/' + encodeURIComponent(pickup) + '/' + encodeURIComponent(drop) + '?version=v3';
}

export function parseRapidoService(tier: string, fareText: string, redirectUrl: string): TransportFare | undefined {
  const vehicle = /^auto\b/i.test(tier) ? 'AUTO' : /^cab\b/i.test(tier) ? 'CAB' : undefined;
  if (!vehicle) return undefined;
  const fare = fareText.match(/^\s*₹\s*([\d,]+(?:\.\d{1,2})?)\s*(?:[-–—]\s*₹?\s*([\d,]+(?:\.\d{1,2})?))?\s*$/);
  if (!fare?.[1]) return undefined;
  const minInr = Number(fare[1].replace(/,/g, ''));
  const maxInr = Number((fare[2] ?? fare[1]).replace(/,/g, ''));
  if (!(minInr > 0 && maxInr >= minInr && Number.isFinite(maxInr))) return undefined;
  return { provider: 'Rapido', rideTier: tier, vehicle, price: { kind: 'LIVE_RANGE', minInr, maxInr }, redirectUrl };
}

async function openBrowser(): Promise<Browser> {
  for (const channel of [undefined, 'chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true, timeout: 2500 });
    } catch {
      // Try installed Chrome or Edge if Playwright's Chromium isn't installed.
    }
  }
  throw new Error('No Chromium browser is available.');
}

export async function fetchRapidoFares(pickup: string, drop: string) {
  const redirectUrl = rapidoTripUrl(pickup, drop);
  const quotes: TransportFare[] = [];
  if (redirectUrl === RAPIDO_URL || activeReadCount >= 2) return { redirectUrl, quotes };

  activeReadCount++;
  let browser: Browser | undefined;
  try {
    browser = await openBrowser();
    const page = await browser.newPage();
    await page.route('**/*', (route) => {
      const request = route.request();
      if ((request.isNavigationRequest() && new URL(request.url()).origin !== bookingOrigin) ||
        ['image', 'font', 'media'].includes(request.resourceType())) return route.abort();
      return route.continue();
    });
    const response = await page.goto(redirectUrl, { waitUntil: 'domcontentloaded', timeout: 8000 });
    if (!response?.ok()) return { redirectUrl, quotes };

    const cards = page.locator(serviceCard);
    await cards.filter({ hasText: /\b(?:auto|cab)\b[^₹]*₹\s*\d/i }).first().waitFor({ timeout: 7500 });
    const rows = await cards.evaluateAll((elements) => elements.map((element) => ({
      tier: element.querySelector('.card-content')?.textContent?.trim() ?? '',
      fare: Array.from(element.children).map((child) => child.textContent?.trim() ?? '').find((text) => text.startsWith('₹')) ?? '',
    })));
    for (const row of rows) {
      const quote = parseRapidoService(row.tier, row.fare, redirectUrl);
      if (quote && !quotes.some((other) => other.rideTier === quote.rideTier)) quotes.push(quote);
    }
  } catch {
    // A missing quote still leaves the provider's trip page available.
  } finally {
    await browser?.close().catch(() => undefined);
    activeReadCount--;
  }
  return { redirectUrl, quotes };
}
