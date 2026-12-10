import { describe, expect, it, vi } from 'vitest';
import { buildTransportFares } from '../../src/modules/transport/cab-comparator.js';
import { fetchLiveVelloreTariffs, parseMayaTariffHtml, parseRedTaxiVelloreHtml } from '../../src/modules/transport/live-tariffs.js';
import { parseRapidoService } from '../../src/modules/transport/rapido-fares.js';

const maya = '<table><tr><td>WAGON R/SWIFT</td><td>Rs.120/- (4 KM)</td><td>Rs.21/-</td><td>Rs.23/-</td></tr></table>';
const cab = '<main>Travel comfortably with sedans and mini vehicles, starting at just ₹12/km.*</main>';
const auto = '<main>Choose an auto in the app to see your fare.</main>';
const route = {
  distanceMeters: 6500, durationSeconds: 1140,
  start: { latitude: 12.9692, longitude: 79.1559 },
  end: { latitude: 12.925, longitude: 79.135 },
};

describe('Published Vellore fares', () => {
  it('reads only explicit fares on Rapido auto and cab cards', () => {
    const url = 'https://m.rapido.bike/unup-home/seo/VIT/Katpadi?version=v3';
    expect(parseRapidoService('Auto', '₹ 54 - ₹ 65', url)).toEqual({
      provider: 'Rapido', vehicle: 'AUTO', rideTier: 'Auto',
      price: { kind: 'LIVE_RANGE', minInr: 54, maxInr: 65 }, redirectUrl: url,
    });
    expect(parseRapidoService('Cab Economy', '₹1,010', url))
      .toMatchObject({ vehicle: 'CAB', price: { kind: 'LIVE_RANGE', minInr: 1010, maxInr: 1010 } });
    expect(parseRapidoService('Auto', '5 minutes', url)).toBeUndefined();
    expect(parseRapidoService('Auto', '₹75 - ₹54', url)).toBeUndefined();
    expect(parseRapidoService('Bike', '₹27', url)).toBeUndefined();
  });

  it('parses only published rates and calculates a Maya meter estimate on the Google road distance', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      return new Response(url.includes('mayacalltaxi') ? maya : url.includes('auto-taxi') ? auto : cab);
    });
    const tariffs = await fetchLiveVelloreTariffs(fetcher);
    expect(tariffs.maya).toHaveLength(2);
    expect(tariffs.redTaxiAutoPerKm).toBeNull();
    const quotes = buildTransportFares(tariffs, route);
    expect(quotes.find((quote) => quote.provider === 'Maya Call Taxi')?.price)
      .toMatchObject({ kind: 'METER_ESTIMATE', amountInr: 172.5 });
    expect(quotes.find((quote) => quote.provider === 'Red Taxi' && quote.vehicle === 'CAB')?.price)
      .toMatchObject({ kind: 'PUBLISHED_PER_KM', amountInr: 12 });
    expect(quotes.filter((quote) => quote.vehicle === 'AUTO').map(({ price }) => price.kind))
      .toEqual(['PROVIDER_APP', 'PROVIDER_APP']);
    expect(buildTransportFares(tariffs).find((quote) => quote.provider === 'Maya Call Taxi')?.price)
      .toMatchObject({ kind: 'PUBLISHED_MINIMUM', amountInr: 120, includedKm: 4 });
  });

  it('keeps unpublished prices, unavailable sources and outstation routes as provider links', async () => {
    expect(parseMayaTariffHtml(maya.replace('(4 KM)', ''))).toEqual([]);
    expect(parseRedTaxiVelloreHtml(auto)).toBeNull();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const missing = await fetchLiveVelloreTariffs(fetcher);
    expect(buildTransportFares(missing, route).every(({ price }) => price.kind === 'PROVIDER_APP')).toBe(true);
    const outstation = buildTransportFares({ maya: parseMayaTariffHtml(maya), redTaxiCabPerKm: 12, redTaxiAutoPerKm: 11 },
      { ...route, end: { latitude: 13.08, longitude: 80.27 } });
    expect(outstation.every(({ price }) => price.kind === 'PROVIDER_APP')).toBe(true);
  });
});
