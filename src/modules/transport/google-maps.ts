import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import type { TransportPlace, TransportPoint } from '../../../shared/transport.js';

interface Coordinates { latitude: number; longitude: number }

export interface GoogleRoadRoute {
  distanceMeters: number;
  durationSeconds: number;
  start?: Coordinates;
  end?: Coordinates;
}

async function mapsRequest<T>(url: string, mask: string, data: object, fetcher: typeof fetch): Promise<T> {
  const key = env.GOOGLE_MAPS_API_KEY;
  if (!key) throw Errors.serviceUnavailable('Google Maps is not configured for live place search and routes.');

  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask },
    body: JSON.stringify(data),
  };
  const send = () => fetcher(url, { ...request, signal: AbortSignal.timeout(6500) }).catch(() => null);
  let response = await send();
  if (!response || [502, 503, 504].includes(response.status)) response = await send();
  if (response?.status === 429) throw Errors.tooManyRequests('Google Maps is busy. Try again shortly.');
  if (response?.status === 400) throw Errors.badRequest('Google Maps could not use that location. Search for it again.');
  if (!response?.ok) throw Errors.serviceUnavailable('Google Maps could not respond right now.');
  return response.json().catch(() => {
    throw Errors.serviceUnavailable('Google Maps returned an unreadable response.');
  }) as Promise<T>;
}

export async function searchGooglePlaces(input: string, fetcher: typeof fetch = globalThis.fetch): Promise<TransportPlace[]> {
  const response = await mapsRequest<{
    suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string } } }[];
  }>('https://places.googleapis.com/v1/places:autocomplete',
    'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text', {
      input,
      includedRegionCodes: ['in'],
      regionCode: 'in',
      locationBias: { circle: { center: { latitude: 12.97, longitude: 79.155 }, radius: 50000 } },
    }, fetcher);
  return (response.suggestions ?? []).flatMap(({ placePrediction }) => {
    const placeId = placePrediction?.placeId;
    const label = placePrediction?.text?.text;
    return placeId && label ? [{ placeId, label }] : [];
  });
}

export async function computeGoogleRoadRoute(pickup: TransportPoint, drop: TransportPoint, fetcher: typeof fetch = globalThis.fetch): Promise<GoogleRoadRoute> {
  function waypoint(point: TransportPoint) {
    return 'placeId' in point ? { placeId: point.placeId } : {
      location: { latLng: { latitude: point.lat, longitude: point.lng } },
    };
  }
  const data = await mapsRequest<{
    routes?: {
      distanceMeters?: number;
      duration?: string;
      legs?: { startLocation?: { latLng?: Coordinates }; endLocation?: { latLng?: Coordinates } }[];
    }[];
  }>('https://routes.googleapis.com/directions/v2:computeRoutes',
    'routes.distanceMeters,routes.duration,routes.legs.startLocation,routes.legs.endLocation', {
      origin: waypoint(pickup),
      destination: waypoint(drop),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
    }, fetcher);
  const route = data.routes?.[0];
  const duration = route?.duration?.match(/^(\d+(?:\.\d+)?)s$/)?.[1];
  if (!route?.distanceMeters || !duration || Number(duration) <= 0) {
    throw Errors.notFound('Driving route for these locations');
  }
  return {
    distanceMeters: route.distanceMeters,
    durationSeconds: Number(duration),
    start: route.legs?.[0]?.startLocation?.latLng,
    end: route.legs?.at(-1)?.endLocation?.latLng,
  };
}
