import * as cheerio from 'cheerio';

export const MAYA_TARIFF_URL = 'https://mayacalltaxi.com/tariff/';
export const MAYA_BOOKING_URL = 'https://mayacalltaxi.com/';
export const RED_TAXI_VELLORE_URL = 'https://www.redtaxi.co.in/taxi-services-in-vellore';
export const RED_TAXI_BIKE_VELLORE_URL = 'https://www.redtaxi.co.in/vellore-bike-taxi';

export interface MayaTariffRates {
  hatchbackMinFare: number;
  hatchbackIncludedKm: number;
  hatchbackNonAcPerKm: number;
  hatchbackAcPerKm: number;
  muvMinFare: number;
  muvIncludedKm: number;
  muvNonAcPerKm: number;
  muvAcPerKm: number;
  source: 'LIVE_WEBSITE' | 'ESTIMATED_TARIFF';
}

export interface RedTaxiRates {
  startingPerKm: number;
  noRushSurcharge: boolean;
  source: 'LIVE_WEBSITE' | 'ESTIMATED_TARIFF';
}

export interface LiveVelloreTariffs {
  maya: MayaTariffRates;
  redTaxi: RedTaxiRates;
  fetchedAt: string;
}

export const DEFAULT_MAYA_RATES: MayaTariffRates = {
  hatchbackMinFare: 120,
  hatchbackIncludedKm: 4,
  hatchbackNonAcPerKm: 21,
  hatchbackAcPerKm: 23,
  muvMinFare: 300,
  muvIncludedKm: 4,
  muvNonAcPerKm: 25,
  muvAcPerKm: 27,
  source: 'ESTIMATED_TARIFF',
};

export const DEFAULT_RED_TAXI_RATES: RedTaxiRates = {
  startingPerKm: 12,
  noRushSurcharge: true,
  source: 'ESTIMATED_TARIFF',
};

const CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;

let cachedTariffs: { data: LiveVelloreTariffs; expiresAt: number } | null = null;

function extractNumber(text: string): number | null {
  const match = text.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Parses Maya Call Taxi's public local meter tariff table from HTML.
 */
export function parseMayaTariffHtml(html: string): MayaTariffRates | null {
  const $ = cheerio.load(html);
  interface ParsedRow {
    minFare: number;
    includedKm: number;
    nonAc: number;
    ac: number;
  }

  let hatchback: ParsedRow | null = null;
  let muv: ParsedRow | null = null;

  for (const row of $('table tr').toArray()) {
    const cols = $(row)
      .find('td, th')
      .map((__, cell) => $(cell).text().trim().replace(/\s+/g, ' '))
      .get();
    if (cols.length < 4) continue;

    const label = cols[0]!.toUpperCase();
    const minMatch = cols[1]!.match(/(\d+(?:\.\d+)?)\s*\/?-?\s*\((\d+(?:\.\d+)?)\s*KM\)/i);
    const minFare = minMatch ? Number(minMatch[1]) : extractNumber(cols[1]!);
    const includedKm = minMatch ? Number(minMatch[2]) : 4;
    const nonAc = extractNumber(cols[2]!);
    const ac = extractNumber(cols[3]!);

    if (!minFare || !includedKm || !nonAc || !ac) continue;

    if (label.includes('WAGON') || label.includes('SWIFT')) {
      hatchback = { minFare, includedKm, nonAc, ac };
    } else if (label.includes('TAVERA') || label.includes('XYLO')) {
      muv = { minFare, includedKm, nonAc, ac };
    }
  }

  if (!hatchback && !muv) {
    return null;
  }

  return {
    hatchbackMinFare: hatchback?.minFare ?? DEFAULT_MAYA_RATES.hatchbackMinFare,
    hatchbackIncludedKm: hatchback?.includedKm ?? DEFAULT_MAYA_RATES.hatchbackIncludedKm,
    hatchbackNonAcPerKm: hatchback?.nonAc ?? DEFAULT_MAYA_RATES.hatchbackNonAcPerKm,
    hatchbackAcPerKm: hatchback?.ac ?? DEFAULT_MAYA_RATES.hatchbackAcPerKm,
    muvMinFare: muv?.minFare ?? DEFAULT_MAYA_RATES.muvMinFare,
    muvIncludedKm: muv?.includedKm ?? DEFAULT_MAYA_RATES.muvIncludedKm,
    muvNonAcPerKm: muv?.nonAc ?? DEFAULT_MAYA_RATES.muvNonAcPerKm,
    muvAcPerKm: muv?.ac ?? DEFAULT_MAYA_RATES.muvAcPerKm,
    source: 'LIVE_WEBSITE',
  };
}

/**
 * Parses Red Taxi's Vellore city page for the published per-km starting fare.
 */
export function parseRedTaxiVelloreHtml(html: string): RedTaxiRates | null {
  const $ = cheerio.load(html);
  const bodyText = $('main, body').text().replace(/\s+/g, ' ');
  const rateMatch =
    bodyText.match(/(?:starting\s+at\s+(?:just\s*)?|from\s*)(?:₹|Rs\.?)\s*(\d+(?:\.\d+)?)\s*\/\s*km/i) ??
    bodyText.match(/(?:₹|Rs\.?)\s*(\d+(?:\.\d+)?)\s*\/\s*km/i);

  if (!rateMatch) return null;
  const startingPerKm = Number(rateMatch[1]);
  if (!Number.isFinite(startingPerKm) || startingPerKm <= 0) return null;

  const noRushSurcharge = /no extra charges|zero surge|no surge/i.test(bodyText);
  return {
    startingPerKm,
    noRushSurcharge,
    source: 'LIVE_WEBSITE',
  };
}

async function fetchHtml(url: string, fetcher: typeof fetch): Promise<string> {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'user-agent': 'VITSY-Campus-Platform/1.0' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}`);
  }
  return response.text();
}

/**
 * Fetches live Vellore taxi tariffs from Maya Call Taxi and Red Taxi with a 15-minute cache
 * and automatic fallback to last verified tariff rates when external sites are unreachable.
 */
export async function fetchLiveVelloreTariffs(
  fetcher: typeof fetch = globalThis.fetch
): Promise<LiveVelloreTariffs> {
  if (process.env.NODE_ENV === 'test' && fetcher === globalThis.fetch) {
    return {
      maya: DEFAULT_MAYA_RATES,
      redTaxi: DEFAULT_RED_TAXI_RATES,
      fetchedAt: new Date().toISOString(),
    };
  }

  const now = Date.now();
  if (cachedTariffs && cachedTariffs.expiresAt > now) {
    return cachedTariffs.data;
  }

  const [mayaResult, redTaxiResult] = await Promise.allSettled([
    fetchHtml(MAYA_TARIFF_URL, fetcher).then((html) => parseMayaTariffHtml(html)),
    fetchHtml(RED_TAXI_VELLORE_URL, fetcher).then((html) => parseRedTaxiVelloreHtml(html)),
  ]);

  const maya =
    mayaResult.status === 'fulfilled' && mayaResult.value
      ? mayaResult.value
      : DEFAULT_MAYA_RATES;
  const redTaxi =
    redTaxiResult.status === 'fulfilled' && redTaxiResult.value
      ? redTaxiResult.value
      : DEFAULT_RED_TAXI_RATES;

  const data: LiveVelloreTariffs = {
    maya,
    redTaxi,
    fetchedAt: new Date(now).toISOString(),
  };

  cachedTariffs = { data, expiresAt: now + CACHE_TTL_MS };
  return data;
}

/**
 * Clears the cached live tariffs (for unit tests).
 */
export function clearLiveTariffCacheForTest(): void {
  cachedTariffs = null;
}
