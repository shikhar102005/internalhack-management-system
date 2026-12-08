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
        <h1 className="font-display text-3xl text-white">
          Cab Fare Comparison &amp; Campus Routes
        </h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Compare Uber, Ola, and Rapido fare estimates from VIT Main Gate with direct deep-links.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border vitsy-slide-down border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}

      <section className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#272730] pb-4">
          <div className="space-y-1">
            <label htmlFor="cab-dest" className="block text-xs font-medium text-[#d4d4dc]">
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
              className="h-9 rounded border border-[#272730] bg-black px-3 text-xs text-white"
            >
              {PRESET_DESTINATIONS.map((d, idx) => (
                <option key={d.label} value={idx}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {comparison && (
            <div className="flex items-center gap-3 font-mono-tabular text-xs text-[#d4d4dc]">
              <span>{comparison.distanceKm} km</span>
              <span>~{comparison.estimatedDurationMinutes} mins</span>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {busy ? (
            <div className="h-28 animate-pulse rounded border border-[#272730] bg-black" />
          ) : (
            comparison?.quotes.map((q) => (
              <div
                key={`${q.provider}-${q.rideTier}`}
                className={`flex flex-col justify-between rounded-md border p-4 text-xs ${
                  q.isLowest
                    ? 'border-[#3fa66b] bg-[#1d3326]/50'
                    : 'border-[#272730] bg-black'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Car className="h-3.5 w-3.5 text-[#fdd633]" aria-hidden="true" />
                      <span className="font-bold text-white">
                        {q.provider} · {q.rideTier}
                      </span>
                    </div>
                    <p className="mt-1 font-mono-tabular text-[#9e9eae]">
                      ETA {q.etaMinutes}m · Surge {q.surgeMultiplier}x
                    </p>
                  </div>
                  {q.isLowest && <StatusBadge label="Lowest" tone="good" />}
                </div>

                <div className="mt-4 flex items-center justify-between">
                  <span className="font-mono-tabular text-lg font-bold text-white">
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
        <h2 className="font-anton text-lg tracking-wide text-white">Static Campus Route Timetables</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {routes.map((route) => (
            <div
              key={route.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <h3 className="text-sm font-bold text-white">{route.name}</h3>
              <p className="mt-1 text-[#9e9eae]">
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
