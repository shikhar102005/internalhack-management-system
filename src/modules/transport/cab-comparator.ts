import {
  DEFAULT_MAYA_RATES,
  DEFAULT_RED_TAXI_RATES,
  MAYA_BOOKING_URL,
  RED_TAXI_BIKE_VELLORE_URL,
  RED_TAXI_VELLORE_URL,
  fetchLiveVelloreTariffs,
  type LiveVelloreTariffs,
} from './live-tariffs.js';

export interface CoordinatePoint {
  label: string;
  lat: number;
  lng: number;
}

export type CabProvider = 'Maya Call Taxi' | 'Red Taxi' | 'Rapido';
export type PricingSource = 'LIVE_WEBSITE' | 'ESTIMATED_TARIFF';

export interface CabFareQuote {
  provider: CabProvider;
  rideTier: string;
  estimatedFareInr: number;
  fareRangeInr: { min: number; max: number };
  etaMinutes: number;
  surgeMultiplier: number;
  redirectUrl: string;
  pricingSource: PricingSource;
  isLowest: boolean;
}

export interface CabComparisonResult {
  distanceKm: number;
  estimatedDurationMinutes: number;
  liveFetchedAt: string;
  lowestQuote: CabFareQuote;
  quotes: CabFareQuote[];
}

interface ProviderTariff {
  provider: CabProvider;
  rideTier: string;
  minFare: number;
  includedKm: number;
  baseFare: number;
  perKm: number;
  perMin: number;
  etaBaseMinutes: number;
  applySurge: (globalSurge: number, hour: number) => number;
  pricingSource: PricingSource;
  redirectUrl: string;
}

const EARTH_RADIUS_KM = 6371;
const ROAD_TORTUOSITY_FACTOR = 1.28;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Calculates road-adjusted distance in kilometers between two coordinates.
 */
export function calculateDistanceKm(pickup: CoordinatePoint, drop: CoordinatePoint): number {
  const dLat = toRadians(drop.lat - pickup.lat);
  const dLng = toRadians(drop.lng - pickup.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(pickup.lat)) *
      Math.cos(toRadians(drop.lat)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightKm = EARTH_RADIUS_KM * c;
  return Number((straightKm * ROAD_TORTUOSITY_FACTOR).toFixed(2));
}

/**
 * Estimates peak-hour surge factor based on local hour of day (IST).
 */
export function getSurgeMultiplier(at: Date = new Date()): number {
  const hour = at.getHours();
  if ((hour >= 8 && hour <= 10) || (hour >= 17 && hour <= 20)) {
    return 1.2;
  }
  if (hour >= 22 || hour < 5) {
    return 1.25;
  }
  return 1.0;
}

function getMayaNightMultiplier(hour: number): number {
  return hour >= 22 || hour < 6 ? 1.2 : 1.0;
}

function buildTariffs(tariffs: LiveVelloreTariffs): readonly ProviderTariff[] {
  const { maya, redTaxi } = tariffs;
  const redPerKm = redTaxi.startingPerKm;
  const redBikePerKm = Math.max(7, Math.round(redPerKm * 0.7));
  const redSedanPerKm = Math.round(redPerKm + 3);

  return [
    {
      provider: 'Rapido',
      rideTier: 'Bike',
      minFare: 30,
      includedKm: 0,
      baseFare: 20,
      perKm: 9,
      perMin: 1,
      etaBaseMinutes: 5,
      applySurge: (surge) => surge,
      pricingSource: 'ESTIMATED_TARIFF',
      redirectUrl: 'https://www.rapido.bike/',
    },
    {
      provider: 'Red Taxi',
      rideTier: 'Bike Taxi',
      minFare: 32,
      includedKm: 2,
      baseFare: 32,
      perKm: redBikePerKm,
      perMin: 0.8,
      etaBaseMinutes: 6,
      applySurge: (surge) => (redTaxi.noRushSurcharge ? 1.0 : surge),
      pricingSource: redTaxi.source,
      redirectUrl: RED_TAXI_BIKE_VELLORE_URL,
    },
    {
      provider: 'Rapido',
      rideTier: 'Auto',
      minFare: 45,
      includedKm: 0,
      baseFare: 35,
      perKm: 13.5,
      perMin: 1.5,
      etaBaseMinutes: 6,
      applySurge: (surge) => surge,
      pricingSource: 'ESTIMATED_TARIFF',
      redirectUrl: 'https://www.rapido.bike/',
    },
    {
      provider: 'Red Taxi',
      rideTier: 'Red Mini',
      minFare: 60,
      includedKm: 2,
      baseFare: 60,
      perKm: redPerKm,
      perMin: 1.0,
      etaBaseMinutes: 7,
      applySurge: (surge) => (redTaxi.noRushSurcharge ? 1.0 : surge),
      pricingSource: redTaxi.source,
      redirectUrl: RED_TAXI_VELLORE_URL,
    },
    {
      provider: 'Red Taxi',
      rideTier: 'Red Sedan',
      minFare: 80,
      includedKm: 2,
      baseFare: 80,
      perKm: redSedanPerKm,
      perMin: 1.2,
      etaBaseMinutes: 8,
      applySurge: (surge) => (redTaxi.noRushSurcharge ? 1.0 : surge),
      pricingSource: redTaxi.source,
      redirectUrl: RED_TAXI_VELLORE_URL,
    },
    {
      provider: 'Maya Call Taxi',
      rideTier: 'Wagon R / Swift (Non-A/C)',
      minFare: maya.hatchbackMinFare,
      includedKm: maya.hatchbackIncludedKm,
      baseFare: maya.hatchbackMinFare,
      perKm: maya.hatchbackNonAcPerKm,
      perMin: 0,
      etaBaseMinutes: 12,
      applySurge: (_surge, hour) => getMayaNightMultiplier(hour),
      pricingSource: maya.source,
      redirectUrl: MAYA_BOOKING_URL,
    },
    {
      provider: 'Maya Call Taxi',
      rideTier: 'Wagon R / Swift (A/C)',
      minFare: maya.hatchbackMinFare,
      includedKm: maya.hatchbackIncludedKm,
      baseFare: maya.hatchbackMinFare,
      perKm: maya.hatchbackAcPerKm,
      perMin: 0,
      etaBaseMinutes: 12,
      applySurge: (_surge, hour) => getMayaNightMultiplier(hour),
      pricingSource: maya.source,
      redirectUrl: MAYA_BOOKING_URL,
    },
    {
      provider: 'Maya Call Taxi',
      rideTier: 'Tavera / Xylo (A/C)',
      minFare: maya.muvMinFare,
      includedKm: maya.muvIncludedKm,
      baseFare: maya.muvMinFare,
      perKm: maya.muvAcPerKm,
      perMin: 0,
      etaBaseMinutes: 15,
      applySurge: (_surge, hour) => getMayaNightMultiplier(hour),
      pricingSource: maya.source,
      redirectUrl: MAYA_BOOKING_URL,
    },
  ];
}

/**
 * Compares Vellore cab/ride fares across Maya Call Taxi, Red Taxi, and Rapido,
 * marks the cheapest option, and returns direct booking redirect URLs.
 */
export function compareCabFares(
  pickup: CoordinatePoint,
  drop: CoordinatePoint,
  at: Date = new Date(),
  liveTariffs: LiveVelloreTariffs = {
    maya: DEFAULT_MAYA_RATES,
    redTaxi: DEFAULT_RED_TAXI_RATES,
    fetchedAt: at.toISOString(),
  }
): CabComparisonResult {
  const distanceKm = calculateDistanceKm(pickup, drop);
  const durationMinutes = Math.max(6, Math.round(distanceKm * 2.6 + 3));
  const globalSurge = getSurgeMultiplier(at);
  const hour = at.getHours();

  const rawQuotes: CabFareQuote[] = buildTariffs(liveTariffs).map((tariff) => {
    const surge = tariff.applySurge(globalSurge, hour);
    const chargeableKm = Math.max(0, distanceKm - tariff.includedKm);
    const raw = (tariff.baseFare + chargeableKm * tariff.perKm + durationMinutes * tariff.perMin) * surge;
    const estimatedFareInr = Math.max(tariff.minFare, Math.round(raw));

    return {
      provider: tariff.provider,
      rideTier: tariff.rideTier,
      estimatedFareInr,
      fareRangeInr: {
        min: Math.max(tariff.minFare, Math.round(estimatedFareInr * 0.94)),
        max: Math.round(estimatedFareInr * 1.1),
      },
      etaMinutes: tariff.etaBaseMinutes + (surge > 1 ? 2 : 0),
      surgeMultiplier: surge,
      redirectUrl: tariff.redirectUrl,
      pricingSource: tariff.pricingSource,
      isLowest: false,
    };
  });

  rawQuotes.sort((a, b) => a.estimatedFareInr - b.estimatedFareInr);
  if (rawQuotes[0]) {
    rawQuotes[0].isLowest = true;
  }

  return {
    distanceKm,
    estimatedDurationMinutes: durationMinutes,
    liveFetchedAt: liveTariffs.fetchedAt,
    lowestQuote: rawQuotes[0]!,
    quotes: rawQuotes,
  };
}

/**
 * Fetches live Vellore tariff rates from Maya Call Taxi and Red Taxi (cached 15 min)
 * and computes Vellore ride fare comparisons.
 */
export async function compareCabFaresLive(
  pickup: CoordinatePoint,
  drop: CoordinatePoint,
  at: Date = new Date()
): Promise<CabComparisonResult> {
  const liveTariffs = await fetchLiveVelloreTariffs();
  return compareCabFares(pickup, drop, at, liveTariffs);
}
