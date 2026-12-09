import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareCabFares, getSurgeMultiplier } from '../../src/modules/transport/cab-comparator.js';
import {
  clearLiveTariffCacheForTest,
  fetchLiveVelloreTariffs,
  parseMayaTariffHtml,
  parseRedTaxiVelloreHtml,
} from '../../src/modules/transport/live-tariffs.js';

describe('Vellore Cab Fare Comparator & Live Tariff Fetcher', () => {
  const vitMainGate = { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 };
  const katpadiStation = { label: 'Katpadi Railway Station', lat: 12.9718, lng: 79.1382 };
  const newBusStand = { label: 'Vellore New Bus Stand', lat: 12.9278, lng: 79.1329 };

  afterEach(() => {
    clearLiveTariffCacheForTest();
  });

  it('compares Maya Call Taxi, Red Taxi, and Rapido without Ola or Uber', () => {
    const offPeak = new Date(2026, 11, 7, 14, 0, 0);
    const result = compareCabFares(vitMainGate, katpadiStation, offPeak);

    expect(result.distanceKm).toBeGreaterThan(1.5);
    expect(result.quotes.length).toBe(8);
    expect(result.lowestQuote.isLowest).toBe(true);
    expect(result.lowestQuote.estimatedFareInr).toBe(result.quotes[0]!.estimatedFareInr);

    const providers = new Set(result.quotes.map((q) => q.provider));
    expect(providers.has('Maya Call Taxi')).toBe(true);
    expect(providers.has('Red Taxi')).toBe(true);
    expect(providers.has('Rapido')).toBe(true);
    expect(providers.has('Uber' as never)).toBe(false);
    expect(providers.has('Ola' as never)).toBe(false);

    for (let i = 1; i < result.quotes.length; i++) {
      expect(result.quotes[i]!.estimatedFareInr).toBeGreaterThanOrEqual(
        result.quotes[i - 1]!.estimatedFareInr
      );
      expect(result.quotes[i]!.isLowest).toBe(false);
    }

    const maya = result.quotes.find((q) => q.provider === 'Maya Call Taxi');
    expect(maya?.redirectUrl).toContain('mayacalltaxi.com');
    const red = result.quotes.find((q) => q.provider === 'Red Taxi');
    expect(red?.redirectUrl).toContain('redtaxi.co.in');
  });

  it('applies Maya 4 km meter tariff, Red Taxi zero rush surge, and peak/night multipliers', () => {
    const peak = new Date(2026, 11, 7, 9, 0, 0);
    const lateNight = new Date(2026, 11, 7, 23, 0, 0);
    const midday = new Date(2026, 11, 7, 13, 0, 0);

    expect(getSurgeMultiplier(midday)).toBe(1.0);
    expect(getSurgeMultiplier(peak)).toBe(1.2);
    expect(getSurgeMultiplier(lateNight)).toBe(1.25);

    const peakResult = compareCabFares(vitMainGate, newBusStand, peak);
    const redMini = peakResult.quotes.find((q) => q.provider === 'Red Taxi' && q.rideTier === 'Red Mini');
    const mayaDay = peakResult.quotes.find((q) => q.provider === 'Maya Call Taxi' && q.rideTier.includes('Non-A/C'));
    expect(redMini?.surgeMultiplier).toBe(1.0);
    expect(mayaDay?.surgeMultiplier).toBe(1.0);

    const nightResult = compareCabFares(vitMainGate, newBusStand, lateNight);
    const mayaNight = nightResult.quotes.find((q) => q.provider === 'Maya Call Taxi' && q.rideTier.includes('Non-A/C'));
    expect(mayaNight?.surgeMultiplier).toBe(1.2);
    expect(mayaNight!.estimatedFareInr).toBeGreaterThan(mayaDay!.estimatedFareInr);
  });

  it('parses live tariff HTML from Maya Call Taxi and Red Taxi Vellore pages and falls back safely', async () => {
    const mayaHtml = `
      <table>
        <tr><td>WAGON R/SWIFT</td><td>Rs.130/- (4 KM)</td><td>Rs.22/-</td><td>Rs.25/-</td></tr>
        <tr><td>TAVERA/XYLO</td><td>Rs.320/- (4 KM)</td><td>Rs.26/-</td><td>Rs.29/-</td></tr>
      </table>
    `;
    const redHtml = `
      <main>
        <p>Travel comfortably in the city with RedTaxi sedans and mini vehicles, starting at just ₹14/km.* Book anytime, even during rush hours and festivals, with no extra charges.</p>
      </main>
    `;

    expect(parseMayaTariffHtml(mayaHtml)).toMatchObject({
      hatchbackMinFare: 130,
      hatchbackIncludedKm: 4,
      hatchbackNonAcPerKm: 22,
      hatchbackAcPerKm: 25,
      muvMinFare: 320,
      muvAcPerKm: 29,
      source: 'LIVE_WEBSITE',
    });
    expect(parseRedTaxiVelloreHtml(redHtml)).toEqual({
      startingPerKm: 14,
      noRushSurcharge: true,
      source: 'LIVE_WEBSITE',
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('mayacalltaxi.com')) return new Response(mayaHtml, { status: 200 });
      if (url.includes('redtaxi.co.in')) return new Response(redHtml, { status: 200 });
      return new Response('not found', { status: 404 });
    });

    const live = await fetchLiveVelloreTariffs(mockFetch as unknown as typeof fetch);
    expect(live.maya.source).toBe('LIVE_WEBSITE');
    expect(live.maya.hatchbackMinFare).toBe(130);
    expect(live.redTaxi.source).toBe('LIVE_WEBSITE');
    expect(live.redTaxi.startingPerKm).toBe(14);

    clearLiveTariffCacheForTest();
    const failingFetch = vi.fn(async () => {
      throw new Error('network down');
    });
    const fallback = await fetchLiveVelloreTariffs(failingFetch as unknown as typeof fetch);
    expect(fallback.maya.source).toBe('ESTIMATED_TARIFF');
    expect(fallback.redTaxi.source).toBe('ESTIMATED_TARIFF');
  });
});
