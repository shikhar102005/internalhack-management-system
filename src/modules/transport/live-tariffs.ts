import * as cheerio from 'cheerio';

export const MAYA_TARIFF_URL = 'https://mayacalltaxi.com/tariff';
export const MAYA_BOOKING_URL = 'https://mayacalltaxi.com/';
export const RED_TAXI_VELLORE_URL = 'https://www.redtaxi.co.in/taxi-services-in-vellore';
export const RED_TAXI_AUTO_URL = 'https://www.redtaxi.co.in/auto-taxi-in-vellore';
export const RED_TAXI_APP_URL = 'https://onelink.to/pu8v9g';

interface MayaMeterTariff {
  rideTier: string;
  minimumInr: number;
  includedKm: number;
  additionalKmInr: number;
}

export interface LiveVelloreTariffs {
  maya: MayaMeterTariff[];
  redTaxiCabPerKm: number | null;
  redTaxiAutoPerKm: number | null;
}

let cachedTariffs: { data: LiveVelloreTariffs; expiresAt: number } | undefined;
let pendingTariffs: Promise<LiveVelloreTariffs> | undefined;

function parseRate(text: string) {
  const value = Number(text.replace(/,/g, '').match(/\d+(\.\d+)?/)?.[0]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parseMayaTariffHtml(html: string): MayaMeterTariff[] {
  const $ = cheerio.load(html);
  const rates = new Map<string, MayaMeterTariff>();
  for (const row of $('table tr').toArray()) {
    const [vehicle, minimum = '', nonAc = '', ac = ''] = $(row).children('td').map((_, cell) => $(cell).text().trim()).get();
    if (!vehicle || !/wagon r|swift|tavera|xylo/i.test(vehicle)) continue;
    const match = minimum.match(/([\d,.]+)\s*(?:\/\s*-)?\s*\((\d+(?:\.\d+)?)\s*km\)/i);
    const minimumInr = parseRate(match?.[1] ?? '');
    const includedKm = parseRate(match?.[2] ?? '');
    if (!minimumInr || !includedKm) continue;
    const model = /wagon r|swift/i.test(vehicle) ? 'Wagon R / Swift' : 'Tavera / Xylo';
    for (const [type, price] of [['Non-A/C', nonAc], ['A/C', ac]] as const) {
      const additionalKmInr = parseRate(price);
      const rideTier = model + ' (' + type + ')';
      if (additionalKmInr) rates.set(rideTier, { rideTier, minimumInr, includedKm, additionalKmInr });
    }
  }
  return [...rates.values()];
}

export function parseRedTaxiVelloreHtml(html: string): number | null {
  const $ = cheerio.load(html);
  const text = $('main').length ? $('main').text() : $('body').text();
  const match = text.match(/(?:start(?:ing|s)\s+(?:at|from)\s+(?:just\s*)?|from\s*)(?:₹|Rs\.?)\s*(\d+(?:\.\d+)?)\s*\/\s*km\b/i);
  return parseRate(match?.[1] ?? '');
}

async function fetchHtml(url: string, fetcher: typeof fetch): Promise<string> {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(5000),
    headers: { 'User-Agent': 'VITSY-Campus-Platform/1.0' },
  });
  return response.ok ? response.text() : '';
}

async function readPublishedTariffs(fetcher: typeof fetch): Promise<LiveVelloreTariffs> {
  const [mayaHtml, cabHtml, autoHtml] = await Promise.all(
    [MAYA_TARIFF_URL, RED_TAXI_VELLORE_URL, RED_TAXI_AUTO_URL].map((url) => fetchHtml(url, fetcher).catch(() => '')),
  );
  return {
    maya: parseMayaTariffHtml(mayaHtml ?? ''),
    redTaxiCabPerKm: parseRedTaxiVelloreHtml(cabHtml ?? ''),
    redTaxiAutoPerKm: parseRedTaxiVelloreHtml(autoHtml ?? ''),
  };
}

export async function fetchLiveVelloreTariffs(fetcher: typeof fetch = globalThis.fetch): Promise<LiveVelloreTariffs> {
  if (fetcher !== globalThis.fetch) return readPublishedTariffs(fetcher);
  if (cachedTariffs && cachedTariffs.expiresAt > Date.now()) return cachedTariffs.data;
  pendingTariffs ??= readPublishedTariffs(fetcher).then((data) => {
    const ttl = data.maya.length && data.redTaxiCabPerKm ? 15 * 60 * 1000 : 60 * 1000;
    cachedTariffs = { data, expiresAt: Date.now() + ttl };
    return data;
  }).finally(() => { pendingTariffs = undefined; });
  return pendingTariffs;
}
