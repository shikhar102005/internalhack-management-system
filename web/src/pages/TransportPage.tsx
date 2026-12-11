import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Car, ExternalLink, LocateFixed } from 'lucide-react';
import type { RideVehicle, TransportComparisonResponse, TransportFare, TransportFaresResponse, TransportPlace, TransportPoint } from '../../../shared/transport.ts';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';
import { apiRequest } from '../lib/api.ts';

const endpoint = '/api/v1/transport';
const vehicleTabs = [{ id: 'AUTO', label: 'Autos' }, { id: 'CAB', label: 'Cabs' }] as const;
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const distance = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

type PlaceField = { text: string; place?: TransportPoint };

function PlaceSearch({ label, field, onChange, action }: {
  label: string;
  field: PlaceField;
  onChange: (field: PlaceField) => void;
  action?: ReactNode;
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
    <div className="transport-field-label dash-row dash-between">
      <label htmlFor={id}>{label}</label>
      {action}
    </div>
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
  const params = new URLSearchParams({ api: '1', travelmode: 'driving' });
  function addPoint(key: 'origin' | 'destination', field: PlaceField) {
    const { place, text } = field;
    params.set(key, place && 'lat' in place ? `${place.lat},${place.lng}` : text.trim());
    if (place && 'placeId' in place) params.set(key + '_place_id', place.placeId);
  }
  addPoint('origin', pickup);
  addPoint('destination', drop);
  return 'https://www.google.com/maps/dir/?' + params.toString();
}

function FareCard({ quote, hasRoute }: { quote: TransportFare; hasRoute: boolean }) {
  const { price } = quote;
  const startingRate = price.kind === 'PUBLISHED_PER_KM' ? 'From ' + money.format(price.amountInr) + '/km' : '';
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
    if (price.kind === 'PUBLISHED_PER_KM') amount = hasRoute ? 'Fare in app' : startingRate;
    else if (price.kind === 'METER_ESTIMATE') amount = '≈ ' + money.format(Math.round(price.amountInr));
    else amount = money.format(price.amountInr);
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
      {price.kind === 'METER_ESTIMATE' && (
        <>Meter estimate. {money.format(price.minimumInr)} for the first {price.includedKm} km, then {money.format(price.additionalKmInr)}/km. Tolls, waiting and night charges may apply.</>
      )}
      {price.kind === 'PUBLISHED_MINIMUM' && 'Published minimum for the first ' + price.includedKm + ' km.'}
      {price.kind === 'PUBLISHED_PER_KM' && <>Advertised starting rate{hasRoute && <> · <span>{startingRate}</span></>}. Check the app for your trip total.</>}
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
  const [compareError, setCompareError] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const routeRequest = useRef<AbortController | undefined>(undefined);
  const locationRequest = useRef<AbortController | undefined>(undefined);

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
      locationRequest.current?.abort();
    };
  }, [log]);

  function updatePlace(change: (field: PlaceField) => void, field: PlaceField) {
    routeRequest.current?.abort();
    change(field);
    setComparing(false);
    setComparison(undefined);
    setCompareError(false);
  }

  function updatePickup(field: PlaceField) {
    locationRequest.current?.abort();
    setLocating(false);
    setLocationError('');
    updatePlace(setPickup, field);
  }

  function useCurrentLocation() {
    const geo = navigator.geolocation;
    if (!geo) {
      setLocationError('Location is unavailable in this browser. Search for your pickup instead.');
      return;
    }
    locationRequest.current?.abort();
    const request = new AbortController();
    locationRequest.current = request;
    setLocationError('');
    setLocating(true);
    geo.getCurrentPosition(({ coords }) => {
      if (request.signal.aborted) return;
      const label = 'Current location';
      const lat = Number(coords.latitude.toFixed(6));
      const lng = Number(coords.longitude.toFixed(6));
      updatePickup({ text: label, place: { label, lat, lng } });
    }, (error) => {
      if (request.signal.aborted) return;
      setLocating(false);
      setLocationError(error.code === 1
        ? 'Location permission is off. Allow it in your browser or search for pickup.'
        : 'Couldn’t get your location. Try again or search for pickup.');
    }, { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 });
  }

  const samePlace = pickup.place && 'placeId' in pickup.place && drop.place && 'placeId' in drop.place &&
    pickup.place.placeId === drop.place.placeId;
  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pickup.place || !drop.place || samePlace || comparing || locating) return;
    routeRequest.current?.abort();
    const controller = new AbortController();
    routeRequest.current = controller;
    setComparing(true);
    setCompareError(false);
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
      if (!controller.signal.aborted) {
        setCompareError(true);
        log({ text: dashboardError(error, 'The Google Maps route is unavailable.'), error: true });
      }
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
          <PlaceSearch label="Pickup" field={pickup} onChange={updatePickup} action={
            <button type="button" className="dash-button transport-locate" disabled={locating} onClick={useCurrentLocation}>
              <LocateFixed aria-hidden="true" /> {locating ? 'Getting location…' : 'Use my location'}
            </button>
          } />
          <PlaceSearch label="Drop-off" field={drop} onChange={(field) => updatePlace(setDrop, field)} />
        </div>
        {locationError && <p className="dash-meta" role="status">{locationError}</p>}
        <div className="dash-row dash-between flex-wrap">
          <button type="submit" className="dash-button" disabled={!pickup.place || !drop.place || !!samePlace || comparing || locating}>
            {comparing ? 'Getting route and fares…' : 'Compare fares'}
          </button>
          {mapsLink && <a className="dash-button" href={googleMapsDirections(pickup, drop)} target="_blank" rel="noopener noreferrer">
            Open Google Maps <ExternalLink aria-hidden="true" />
          </a>}
        </div>
      </form>
      {samePlace && <p className="dash-feedback">Choose different pickup and drop-off locations.</p>}
      {compareError && <p className="dash-feedback" role="status">Couldn’t calculate this trip. Try again or open Google Maps.</p>}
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
