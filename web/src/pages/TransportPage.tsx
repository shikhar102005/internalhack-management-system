import { useEffect, useState } from 'react';
import { Bus, Car, ExternalLink } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import { apiRequest, type CabComparisonResponse, type TransportRouteRecord } from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const destinations = [
  { label: 'Katpadi Jn Railway Station', lat: 12.9718, lng: 79.1382 },
  { label: 'Vellore New Bus Stand', lat: 12.9278, lng: 79.1329 },
  { label: 'CMC Hospital Vellore', lat: 12.9249, lng: 79.1353 },
];
const tabs = [{ id: 'fares', label: 'Cab fares' }, { id: 'routes', label: 'Campus routes' }] as const;
const pickup = { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 };

export function TransportPage() {
  const [view, setView] = useState<typeof tabs[number]['id']>('fares');
  const [selected, setSelected] = useState(0);
  const [request, setRequest] = useState({ destination: 0, revision: 0 });
  const [result, setResult] = useState<{ key: string; comparison?: CabComparisonResponse; error?: string }>();
  const routes = useDashboardResource<{ routes: TransportRouteRecord[] }>('/api/v1/transport/routes');
  const key = request.destination + ':' + request.revision;
  const current = result?.key === key ? result : undefined;
  const comparison = current?.comparison;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void apiRequest<CabComparisonResponse>('/api/v1/transport/cabs/compare', {
      signal, method: 'POST', body: JSON.stringify({ pickup, drop: destinations[request.destination] }),
    }).then((comparison) => {
      if (!signal.aborted) setResult({ key, comparison });
    }).catch((error) => {
      if (!signal.aborted) setResult({ key, error: dashboardError(error, 'Cab fares are unavailable.') });
    });
    return () => controller.abort();
  }, [key, request.destination]);

  return (
    <DashboardPage title="Transport" icon={Car} color="blue" className="dash-transport-page">
      <DashboardTabs tabs={tabs} selected={view} onSelect={setView} label="Transport sections" />
      <div className="dash-panel">
        {view === 'fares' ? <>
          <div className="dash-row dash-between flex-wrap">
            <label className="dash-row flex-wrap"><strong>From VIT Main Gate to</strong>
              <select className="dash-input" aria-label="Destination" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
                {destinations.map((destination, i) => <option key={destination.label} value={i}>{destination.label}</option>)}
              </select>
            </label>
            <button className="dash-button" type="button" onClick={() => setRequest((previous) => ({ destination: selected, revision: previous.revision + 1 }))}>Compare fares</button>
          </div>
          {comparison && (
            <div className="dash-row">
              <span className="dash-chip">{comparison.distanceKm} km · about {comparison.estimatedDurationMinutes} min</span>
              <span className="dash-chip">Vellore providers · Maya Call Taxi, Red Taxi, Rapido</span>
            </div>
          )}
          <DashboardPages key={key} items={comparison?.quotes ?? []} label="Cab fare" limit={4} desktopSize={4}
            empty={current?.error || (current ? 'No fares returned.' : 'Comparing fares…')}
            renderItem={(quote) => (
              <article className="dash-card" key={quote.provider + quote.rideTier}>
                <div className="dash-row dash-between">
                  <h2>{quote.provider} · {quote.rideTier}</h2>
                  <div className="dash-row">
                    {quote.pricingSource === 'LIVE_WEBSITE' && <span className="dash-chip">Live tariff</span>}
                    {quote.isLowest && <span className="dash-chip dash-chip-good">Lowest fare</span>}
                  </div>
                </div>
                <p className="dash-meta">
                  Pickup in {quote.etaMinutes} min · {quote.surgeMultiplier === 1 ? 'No surge (1×)' : `${quote.surgeMultiplier}× surge`}
                </p>
                <div className="dash-row dash-between"><strong className="dash-money">₹{quote.estimatedFareInr}</strong>
                  {quote.redirectUrl && <a href={quote.redirectUrl} target="_blank" rel="noopener noreferrer" className="dash-button">
                    Book <ExternalLink aria-hidden="true" />
                  </a>}
                </div>
              </article>
            )} />
        </> : <DashboardPages items={routes.data?.routes ?? []} label="Campus route" limit={4} desktopSize={4}
          empty={routes.loading ? 'Loading timetables…' : routes.failed ? 'Campus routes are unavailable.' : 'No routes listed.'}
          renderItem={(route) => (
            <article className="dash-card" key={route.id}>
              <div className="dash-row"><Bus aria-hidden="true" /><h2>{route.name}</h2></div>
              <p className="dash-meta">{route.origin} → {route.destination}</p>
              <div className="dash-row">{route.scheduleTimes.map((time) => <span className="dash-chip" key={time}>{time}</span>)}</div>
            </article>
          )} />}
      </div>
    </DashboardPage>
  );
}
