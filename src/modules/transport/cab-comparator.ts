export interface CoordinatePoint {
  label: string;
  lat: number;
  lng: number;
}

export interface CabFareQuote {
  provider: 'Uber' | 'Ola' | 'Rapido';
  rideTier: string;
  estimatedFareInr: number;
  fareRangeInr: { min: number; max: number };
  etaMinutes: number;
  surgeMultiplier: number;
  redirectUrl: string;
  isLowest: boolean;
}

export interface CabComparisonResult {
  distanceKm: number;
  estimatedDurationMinutes: number;
  lowestQuote: CabFareQuote;
  quotes: CabFareQuote[];
}

interface ProviderTariff {
  provider: 'Uber' | 'Ola' | 'Rapido';
  rideTier: string;
  baseFare: number;
  perKm: number;
  perMin: number;
  minFare: number;
  etaBaseMinutes: number;
  buildRedirectUrl: (pickup: CoordinatePoint, drop: CoordinatePoint) => string;
}

const EARTH_RADIUS_KM = 6371;
const ROAD_TORTUOSITY_FACTOR = 1.28;

const TARIFFS: readonly ProviderTariff[] = [
  {
    provider: 'Rapido',
    rideTier: 'Bike',
    baseFare: 20,
    perKm: 9,
    perMin: 1,
    minFare: 30,
    etaBaseMinutes: 4,
    buildRedirectUrl: () => 'https://www.rapido.bike/',
  },
  {
    provider: 'Rapido',
    rideTier: 'Auto',
    baseFare: 35,
    perKm: 13.5,
    perMin: 1.5,
    minFare: 45,
    etaBaseMinutes: 5,
    buildRedirectUrl: () => 'https://www.rapido.bike/',
  },
  {
    provider: 'Ola',
    rideTier: 'Auto',
    baseFare: 38,
    perKm: 14,
    perMin: 1.5,
    minFare: 50,
    etaBaseMinutes: 6,
    buildRedirectUrl: (p, d) =>
      `https://book.olacabs.com/?lat=${p.lat}&lng=${p.lng}&drop_lat=${d.lat}&drop_lng=${d.lng}&category=auto`,
  },
  {
    provider: 'Uber',
    rideTier: 'Uber Auto',
    baseFare: 36,
    perKm: 14.5,
    perMin: 1.6,
    minFare: 50,
    etaBaseMinutes: 5,
    buildRedirectUrl: (p, d) =>
      `https://m.uber.com/ul/?action=setPickup&pickup[latitude]=${p.lat}&pickup[longitude]=${p.lng}&pickup[nickname]=${encodeURIComponent(p.label)}&dropoff[latitude]=${d.lat}&dropoff[longitude]=${d.lng}&dropoff[nickname]=${encodeURIComponent(d.label)}`,
  },
  {
    provider: 'Uber',
    rideTier: 'Uber Go',
    baseFare: 55,
    perKm: 16.5,
    perMin: 2.0,
    minFare: 75,
    etaBaseMinutes: 7,
    buildRedirectUrl: (p, d) =>
      `https://m.uber.com/ul/?action=setPickup&pickup[latitude]=${p.lat}&pickup[longitude]=${p.lng}&pickup[nickname]=${encodeURIComponent(p.label)}&dropoff[latitude]=${d.lat}&dropoff[longitude]=${d.lng}&dropoff[nickname]=${encodeURIComponent(d.label)}`,
  },
  {
    provider: 'Ola',
    rideTier: 'Mini',
    baseFare: 58,
    perKm: 16,
    perMin: 2.0,
    minFare: 79,
    etaBaseMinutes: 8,
    buildRedirectUrl: (p, d) =>
      `https://book.olacabs.com/?lat=${p.lat}&lng=${p.lng}&drop_lat=${d.lat}&drop_lng=${d.lng}&category=mini`,
  },
];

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

/**
 * Compares estimated fares across Uber, Ola, and Rapido, marks the cheapest option,
 * and returns direct booking redirect URLs.
 */
export function compareCabFares(
  pickup: CoordinatePoint,
  drop: CoordinatePoint,
  at: Date = new Date()
): CabComparisonResult {
  const distanceKm = calculateDistanceKm(pickup, drop);
  const durationMinutes = Math.max(6, Math.round(distanceKm * 2.6 + 3));
  const surge = getSurgeMultiplier(at);

  const rawQuotes: CabFareQuote[] = TARIFFS.map((tariff) => {
    const raw =
      (tariff.baseFare + distanceKm * tariff.perKm + durationMinutes * tariff.perMin) * surge;
    const estimatedFareInr = Math.max(tariff.minFare, Math.round(raw));
    return {
      provider: tariff.provider,
      rideTier: tariff.rideTier,
      estimatedFareInr,
      fareRangeInr: {
        min: Math.max(tariff.minFare, Math.round(estimatedFareInr * 0.92)),
        max: Math.round(estimatedFareInr * 1.12),
      },
      etaMinutes: tariff.etaBaseMinutes + (surge > 1 ? 2 : 0),
      surgeMultiplier: surge,
      redirectUrl: tariff.buildRedirectUrl(pickup, drop),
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
    lowestQuote: rawQuotes[0]!,
    quotes: rawQuotes,
  };
}
