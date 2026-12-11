import type { RidePrice, TransportComparisonResponse, TransportFare, TransportFaresResponse, TransportPoint } from '../../../shared/transport.js';
import { computeGoogleRoadRoute, type GoogleRoadRoute } from './google-maps.js';
import {
  fetchLiveVelloreTariffs, MAYA_BOOKING_URL, MAYA_TARIFF_URL, RED_TAXI_APP_URL, RED_TAXI_AUTO_URL, RED_TAXI_VELLORE_URL,
  type LiveVelloreTariffs,
} from './live-tariffs.js';
import { fetchRapidoFares, RAPIDO_URL } from './rapido-fares.js';

// Keep city-meter rates within the Vellore/Katpadi area. Google routing can cover destinations beyond it.
function isLocal(point: GoogleRoadRoute['start']) {
  return Boolean(point && point.latitude >= 12.86 && point.latitude <= 13.025 &&
    point.longitude >= 79.07 && point.longitude <= 79.23);
}

function publishedRate(amountInr: number | null, sourceUrl: string): RidePrice {
  return amountInr == null ? { kind: 'PROVIDER_APP' } : { kind: 'PUBLISHED_PER_KM', amountInr, sourceUrl };
}

export function buildTransportFares(tariffs: LiveVelloreTariffs, route?: GoogleRoadRoute): TransportFare[] {
  const local = !route || (isLocal(route.start) && isLocal(route.end));
  const maya = local ? tariffs.maya : [];
  const mayaRates: TransportFare[] = maya.map((rate) => {
    const extraKm = route ? Math.max(0, route.distanceMeters / 1000 - rate.includedKm) : 0;
    const price: RidePrice = route ? {
      kind: 'METER_ESTIMATE', sourceUrl: MAYA_TARIFF_URL,
      amountInr: Math.round((rate.minimumInr + extraKm * rate.additionalKmInr) * 100) / 100,
      minimumInr: rate.minimumInr, includedKm: rate.includedKm, additionalKmInr: rate.additionalKmInr,
    } : {
      kind: 'PUBLISHED_MINIMUM', amountInr: rate.minimumInr, includedKm: rate.includedKm, sourceUrl: MAYA_TARIFF_URL,
    };
    return { provider: 'Maya Call Taxi', rideTier: rate.rideTier, vehicle: 'CAB', price, redirectUrl: MAYA_BOOKING_URL };
  });
  const [mayaFirst, ...mayaOtherRates] = mayaRates;
  const quotes: TransportFare[] = [
    {
      provider: 'Red Taxi', rideTier: 'Auto', vehicle: 'AUTO',
      price: publishedRate(local ? tariffs.redTaxiAutoPerKm : null, RED_TAXI_AUTO_URL), redirectUrl: RED_TAXI_APP_URL,
    },
    { provider: 'Rapido', rideTier: 'Auto', vehicle: 'AUTO', price: { kind: 'PROVIDER_APP' }, redirectUrl: RAPIDO_URL },
    mayaFirst ?? {
      provider: 'Maya Call Taxi', rideTier: 'Cab', vehicle: 'CAB', price: { kind: 'PROVIDER_APP' }, redirectUrl: MAYA_BOOKING_URL,
    },
    {
      provider: 'Red Taxi', rideTier: 'Mini / Sedan', vehicle: 'CAB',
      price: publishedRate(local ? tariffs.redTaxiCabPerKm : null, RED_TAXI_VELLORE_URL), redirectUrl: RED_TAXI_APP_URL,
    },
    { provider: 'Rapido', rideTier: 'Cab', vehicle: 'CAB', price: { kind: 'PROVIDER_APP' }, redirectUrl: RAPIDO_URL },
    ...mayaOtherRates,
  ];
  return quotes;
}

export async function listPublishedTransportFares(): Promise<TransportFaresResponse> {
  return { quotes: buildTransportFares(await fetchLiveVelloreTariffs()) };
}

function providerWaypoint(point: TransportPoint, snapped: GoogleRoadRoute['start']) {
  if ('lat' in point) return `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
  return snapped ? `${snapped.latitude.toFixed(6)},${snapped.longitude.toFixed(6)}` : point.label;
}

export async function compareCabFaresLive(pickup: TransportPoint, drop: TransportPoint): Promise<TransportComparisonResponse> {
  const route = await computeGoogleRoadRoute(pickup, drop);
  const [tariffs, rapido] = await Promise.all([
    fetchLiveVelloreTariffs(),
    fetchRapidoFares(providerWaypoint(pickup, route.start), providerWaypoint(drop, route.end)),
  ]);
  const quotes = buildTransportFares(tariffs, route).flatMap((quote) => {
    if (quote.provider !== 'Rapido') return [quote];
    const matches = rapido.quotes.filter((rate) => rate.vehicle === quote.vehicle);
    return matches.length ? matches : [{ ...quote, redirectUrl: rapido.redirectUrl }];
  });
  return {
    distanceKm: route.distanceMeters / 1000,
    estimatedDurationMinutes: Math.ceil(route.durationSeconds / 60),
    routeSource: 'GOOGLE_MAPS',
    localTariffsApply: isLocal(route.start) && isLocal(route.end),
    quotes,
  };
}
