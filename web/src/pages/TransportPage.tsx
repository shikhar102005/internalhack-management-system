import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Car, ExternalLink } from 'lucide-react';
import type { RideVehicle, TransportComparisonResponse, TransportFare, TransportFaresResponse, TransportPlace } from '../../../shared/transport.ts';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';
import { apiRequest } from '../lib/api.ts';

const endpoint = '/api/v1/transport';
const vehicleTabs = [{ id: 'AUTO', label: 'Autos' }, { id: 'CAB', label: 'Cabs' }] as const;
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const distance = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

type PlaceField = { text: string; place?: TransportPlace };

function PlaceSearch({ label, field, onChange }: {
  label: string;
  field: PlaceField;
  onChange: (field: PlaceField) => void;
}) {
  const id = useId();
  const list = id + '-places';
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; places: TransportPlace[]; failed?: true }>();
  const log = usePageLog();
  const query = expanded && !field.place ? field.text.trim() : '';
  const current = result?.query === query ? result : undefined;
  const suggestions = current?.places ?? [];
  const showList = query.length >= 3;

  useEffect(() => {
    if (query.length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiRequest<{ places: TransportPlace[] }>(endpoint + '/places/search', {
        method: 'POST', body: JSON.stringify({ input: query }), signal: controller.signal,
      }).then(({ places }) => {
        if (!controller.signal.aborted) setResult({ query, places });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ query, places: [], failed: true });
          log({ text: dashboardError(error, 'Place search is unavailable.'), error: true, key: 'transport-place-search' });
        }
      });
    }, 375);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, log]);

  function pick(place: TransportPlace) {
    onChange({ text: place.label, place });
    setExpanded(false);
    setActive(-1);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      setExpanded(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setExpanded(true);
      if (suggestions.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((previous) => previous < 0 ? (step === 1 ? 0 : suggestions.length - 1) :
          (previous + step + suggestions.length) % suggestions.length);
      }
    } else if (event.key === 'Enter' && showList) {
      event.preventDefault();
      const selected = suggestions[Math.max(0, active)];
      if (selected) pick(selected);
    }
  }

  return <div className="transport-place">
    <label htmlFor={id}>{label}</label>
    <input
      id={id} className="dash-input" role="combobox" aria-autocomplete="list"
      aria-expanded={showList && suggestions.length > 0}
      aria-controls={showList && suggestions.length ? list : undefined}
      aria-activedescendant={showList && suggestions[active] ? list + '-' + active : undefined}
      autoComplete="off" maxLength={200} placeholder={'Search ' + label.toLowerCase()}
      value={field.text} onKeyDown={handleKey} onFocus={() => setExpanded(true)} onBlur={() => setExpanded(false)}
      onChange={(event) => {
        setExpanded(true);
        setActive(-1);
        onChange({ text: event.target.value });
      }}
    />
    {showList && <div className="transport-suggestions">
      {suggestions.length ? <ul id={list} role="listbox" aria-label={label + ' suggestions'}>
        {suggestions.map((place, index) => <li
          key={place.placeId} id={list + '-' + index} role="option" aria-selected={active === index}
          onMouseDown={(event) => event.preventDefault()} onClick={() => pick(place)}
        >{place.label}</li>)}
      </ul> : <p role="status">{current?.failed ? 'Place search unavailable.' : current ? 'No matching places.' : 'Searching Google Maps…'}</p>}
      <small>Google Maps</small>
    </div>}
  </div>;
}

function googleMapsDirections(pickup: PlaceField, drop: PlaceField) {
  const params = new URLSearchParams({ api: '1', origin: pickup.text.trim(), destination: drop.text.trim(), travelmode: 'driving' });
  if (pickup.place) params.set('origin_place_id', pickup.place.placeId);
  if (drop.place) params.set('destination_place_id', drop.place.placeId);
  return 'https://www.google.com/maps/dir/?' + params.toString();
}

function FareCard({ quote, hasRoute }: { quote: TransportFare; hasRoute: boolean }) {
  const { price } = quote;
  let amount: string;
  let action = 'Open provider';
  if (price.kind === 'LIVE_RANGE') {
    amount = money.format(price.minInr);
    if (price.minInr !== price.maxInr) amount += '–' + money.format(price.maxInr);
    action = 'Open trip';
  } else if (price.kind === 'PROVIDER_APP') {
    if (quote.provider === 'Rapido') {
      amount = hasRoute ? 'Quote unavailable' : 'Select a trip';
      action = hasRoute ? 'Open trip' : 'Open provider';
    } else {
      amount = quote.provider === 'Red Taxi' ? 'Fare in app' : 'Check provider';
      action = quote.provider === 'Red Taxi' ? 'Open Red Taxi' : 'Check fare';
    }
  } else {
    amount = price.kind === 'PUBLISHED_PER_KM' ? 'From ' + money.format(price.amountInr) + '/km' : money.format(price.amountInr);
    if (quote.provider === 'Red Taxi') action = 'Open Red Taxi';
  }
  return <article className="dash-card">
    <h2>{quote.provider} · {quote.rideTier}</h2>
    <div className="dash-row dash-between">
      <strong className="dash-money">{amount}</strong>
      <a href={quote.redirectUrl} target="_blank" rel="noopener noreferrer" className="dash-button">
        {action} <ExternalLink aria-hidden="true" />
      </a>
    </div>
    <p className="dash-meta">
      {price.kind === 'METER_ESTIMATE' && 'Meter estimate before tolls, waiting and night charges.'}
      {price.kind === 'PUBLISHED_MINIMUM' && 'Published minimum for the first ' + price.includedKm + ' km.'}
      {price.kind === 'PUBLISHED_PER_KM' && 'Published starting rate. Check the app for your trip total.'}
      {price.kind === 'LIVE_RANGE' && 'Live Rapido estimate. Fare may change.'}
      {price.kind === 'PROVIDER_APP' && (quote.provider === 'Rapido'
        ? (hasRoute ? 'Check this trip on Rapido.' : 'Compare a pickup and drop-off to request a live estimate.')
        : quote.provider === 'Red Taxi' ? 'Red Taxi shows the trip price in its app.' : 'Check trip price and availability with the provider.')}
      {'sourceUrl' in price && <> <a href={price.sourceUrl} target="_blank" rel="noopener noreferrer" className="dash-link">Tariff</a></>}
    </p>
  </article>;
}

export function TransportPage() {
  const [pickup, setPickup] = useState<PlaceField>({ text: '' });
  const [drop, setDrop] = useState<PlaceField>({ text: '' });
  const [vehicle, setVehicle] = useState<RideVehicle>('CAB');
  const [published, setPublished] = useState<TransportFaresResponse>();
  const [comparison, setComparison] = useState<TransportComparisonResponse>();
  const log = usePageLog();
  const [comparing, setComparing] = useState(false);
  const routeRequest = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<TransportFaresResponse>(endpoint + '/fares', { signal: controller.signal }).then((fares) => {
      if (!controller.signal.aborted) setPublished(fares);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setPublished({ quotes: [] });
        log({ text: dashboardError(error, 'Provider fares are unavailable.'), error: true });
      }
    });
    return () => {
      controller.abort();
      routeRequest.current?.abort();
    };
  }, [log]);

  function updatePlace(change: (field: PlaceField) => void, field: PlaceField) {
    routeRequest.current?.abort();
    change(field);
    setComparing(false);
    setComparison(undefined);
  }

  const samePlace = pickup.place && pickup.place.placeId === drop.place?.placeId;
  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pickup.place || !drop.place || samePlace || comparing) return;
    routeRequest.current?.abort();
    const controller = new AbortController();
    routeRequest.current = controller;
    setComparing(true);
    setComparison(undefined);
    try {
      const result = await apiRequest<TransportComparisonResponse>(endpoint + '/cabs/compare', {
        method: 'POST', signal: controller.signal, body: JSON.stringify({ pickup: pickup.place, drop: drop.place }),
      });
      if (!controller.signal.aborted) {
        setComparison(result);
        log({ text: 'Route and fare comparison loaded.' });
      }
    } catch (error) {
      if (!controller.signal.aborted) log({ text: dashboardError(error, 'The Google Maps route is unavailable.'), error: true });
    } finally {
      if (!controller.signal.aborted) setComparing(false);
    }
  }

  const fares = (comparison?.quotes ?? published?.quotes ?? []).filter((quote) => quote.vehicle === vehicle);
  const mapsLink = pickup.text.trim().length > 1 && drop.text.trim().length > 1;

  return <DashboardPage title="Transport" icon={Car} color="blue" className="dash-transport-page">
    <div className="dash-panel">
      <form className="dash-form" onSubmit={(event) => void compare(event)}>
        <div className="transport-fields">
          <PlaceSearch label="Pickup" field={pickup} onChange={(field) => updatePlace(setPickup, field)} />
          <PlaceSearch label="Drop-off" field={drop} onChange={(field) => updatePlace(setDrop, field)} />
        </div>
        <div className="dash-row dash-between flex-wrap">
          <button type="submit" className="dash-button" disabled={!pickup.place || !drop.place || !!samePlace || comparing}>
            {comparing ? 'Getting route and fares…' : 'Compare fares'}
          </button>
          {mapsLink && <a className="dash-button" href={googleMapsDirections(pickup, drop)} target="_blank" rel="noopener noreferrer">
            Open Google Maps <ExternalLink aria-hidden="true" />
          </a>}
        </div>
      </form>
      {samePlace && <p className="dash-feedback">Choose different pickup and drop-off locations.</p>}
      {comparison && <div className="dash-feedback dash-row flex-wrap" role="status">
        <strong>{distance.format(comparison.distanceKm)} km · about {comparison.estimatedDurationMinutes} min with traffic</strong>
        <span className="dash-chip">Google Maps</span>
        {!comparison.localTariffsApply && <span>Check providers for fares outside Vellore.</span>}
      </div>}
      <DashboardTabs tabs={vehicleTabs} selected={vehicle} onSelect={setVehicle} label="Vehicle type" />
      <DashboardPages key={vehicle + (comparison ? ':trip' : ':rates')} items={fares} label={vehicle === 'AUTO' ? 'Auto fare' : 'Cab fare'}
        desktopSize={4}
        empty={published ? 'No provider fares available.' : 'Loading provider rates…'}
        renderItem={(quote) => <FareCard key={quote.provider + quote.rideTier} quote={quote} hasRoute={!!comparison} />} />
    </div>
  </DashboardPage>;
}
