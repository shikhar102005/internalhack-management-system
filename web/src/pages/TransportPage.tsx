import { useEffect, useState } from 'react';
import { Car, ExternalLink } from 'lucide-react';
import {
  apiRequest,
  type CabComparisonResponse,
  type TransportRouteRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

const PRESET_DESTINATIONS = [
  { label: 'Katpadi Jn Railway Station', lat: 12.9718, lng: 79.1382 },
  { label: 'Vellore New Bus Stand', lat: 12.9278, lng: 79.1329 },
  { label: 'CMC Hospital Vellore', lat: 12.9249, lng: 79.1353 },
];

export function TransportPage() {
  const [selectedPreset, setSelectedPreset] = useState(0);
  const [comparison, setComparison] = useState<CabComparisonResponse | null>(null);
  const [routes, setRoutes] = useState<TransportRouteRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function runComparison(index: number) {
    setBusy(true);
    setError('');
    const dest = PRESET_DESTINATIONS[index] ?? PRESET_DESTINATIONS[0]!;
    try {
      const res = await apiRequest<CabComparisonResponse>('/api/v1/transport/cabs/compare', {
        method: 'POST',
        body: JSON.stringify({
          pickup: { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 },
          drop: dest,
        }),
      });
      setComparison(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Cab comparison failed');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    const dest = PRESET_DESTINATIONS[0]!;
    apiRequest<CabComparisonResponse>('/api/v1/transport/cabs/compare', {
      method: 'POST',
      body: JSON.stringify({
        pickup: { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 },
        drop: dest,
      }),
    })
      .then((res) => {
        if (active) setComparison(res);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Cab comparison failed');
      });

    apiRequest<{ routes: TransportRouteRecord[] }>('/api/v1/transport/routes')
      .then((res) => {
        if (active) setRoutes(res.routes);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#f3ece3]">
          Cab Fare Comparison &amp; Campus Routes
        </h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Compare Uber, Ola, and Rapido fare estimates from VIT Main Gate with direct deep-links.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}

      <section className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#3d342b] pb-4">
          <div className="space-y-1">
            <label htmlFor="cab-dest" className="block text-xs font-medium text-[#c4b6a6]">
              Destination from VIT Main Gate
            </label>
            <select
              id="cab-dest"
              value={selectedPreset}
              onChange={(e) => {
                const idx = Number(e.target.value);
                setSelectedPreset(idx);
                void runComparison(idx);
              }}
              className="h-9 rounded border border-[#3d342b] bg-[#1a1714] px-3 text-xs text-[#f3ece3]"
            >
              {PRESET_DESTINATIONS.map((d, idx) => (
                <option key={d.label} value={idx}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {comparison && (
            <div className="flex items-center gap-3 font-mono-tabular text-xs text-[#c4b6a6]">
              <span>{comparison.distanceKm} km</span>
              <span>~{comparison.estimatedDurationMinutes} mins</span>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {busy ? (
            <div className="h-28 animate-pulse rounded border border-[#3d342b] bg-[#1a1714]" />
          ) : (
            comparison?.quotes.map((q) => (
              <div
                key={`${q.provider}-${q.rideTier}`}
                className={`flex flex-col justify-between rounded-md border p-4 text-xs ${
                  q.isLowest
                    ? 'border-[#3fa66b] bg-[#1d3326]/50'
                    : 'border-[#3d342b] bg-[#1a1714]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Car className="h-3.5 w-3.5 text-[#d9772c]" aria-hidden="true" />
                      <span className="font-bold text-[#f3ece3]">
                        {q.provider} · {q.rideTier}
                      </span>
                    </div>
                    <p className="mt-1 font-mono-tabular text-[#a69888]">
                      ETA {q.etaMinutes}m · Surge {q.surgeMultiplier}x
                    </p>
                  </div>
                  {q.isLowest && <StatusBadge label="Lowest" tone="good" />}
                </div>

                <div className="mt-4 flex items-center justify-between">
                  <span className="font-mono-tabular text-lg font-bold text-[#f3ece3]">
                    ₹{q.estimatedFareInr}
                  </span>
                  <a
                    href={q.redirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded bg-[#2b6be0] px-2.5 text-xs font-semibold text-white hover:bg-[#2258bf]"
                  >
                    <span>Book</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-[#f3ece3]">Static Campus Route Timetables</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {routes.map((route) => (
            <div
              key={route.id}
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <h3 className="text-sm font-bold text-[#f3ece3]">{route.name}</h3>
              <p className="mt-1 text-[#a69888]">
                {route.origin} → {route.destination}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {route.scheduleTimes.map((t) => (
                  <StatusBadge key={t} label={t} tone="neutral" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
