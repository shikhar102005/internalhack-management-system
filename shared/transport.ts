export interface TransportPlace {
  placeId: string;
  label: string;
}

export type TransportPoint = TransportPlace | { label: string; lat: number; lng: number };

export type RideVehicle = 'AUTO' | 'CAB';

export type RidePrice =
  | { kind: 'METER_ESTIMATE'; amountInr: number; sourceUrl: string; minimumInr: number; includedKm: number; additionalKmInr: number }
  | { kind: 'PUBLISHED_MINIMUM'; amountInr: number; includedKm: number; sourceUrl: string }
  | { kind: 'PUBLISHED_PER_KM'; amountInr: number; sourceUrl: string }
  | { kind: 'LIVE_RANGE'; minInr: number; maxInr: number }
  | { kind: 'PROVIDER_APP' };

export interface TransportFare {
  provider: 'Maya Call Taxi' | 'Red Taxi' | 'Rapido';
  rideTier: string;
  vehicle: RideVehicle;
  price: RidePrice;
  redirectUrl: string;
}

export interface TransportFaresResponse {
  quotes: TransportFare[];
}

export interface TransportComparisonResponse extends TransportFaresResponse {
  distanceKm: number;
  estimatedDurationMinutes: number;
  routeSource: 'GOOGLE_MAPS';
  localTariffsApply: boolean;
}
