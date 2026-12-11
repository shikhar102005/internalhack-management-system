import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransportFare } from '../../../shared/transport.ts';
import { TransportPage } from '../pages/TransportPage.tsx';
import { PageLogButton, PageLogProvider } from '../components/PageLog.tsx';

const pickup = { label: 'VIT Main Gate, Vellore', placeId: 'vit-main' };
const drop = { label: 'Katpadi Junction, Vellore', placeId: 'katpadi' };
const cab: TransportFare = {
  provider: 'Red Taxi', rideTier: 'Mini / Sedan', vehicle: 'CAB',
  price: { kind: 'PUBLISHED_PER_KM', amountInr: 12, sourceUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore' },
  redirectUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore',
};
const rapidoAuto: TransportFare = {
  provider: 'Rapido', rideTier: 'Auto', vehicle: 'AUTO',
  price: { kind: 'LIVE_RANGE', minInr: 54, maxInr: 65 }, redirectUrl: 'https://m.rapido.bike/unup-home/seo/VIT/Katpadi?version=v3',
};
const redAuto: TransportFare = {
  provider: 'Red Taxi', rideTier: 'Auto', vehicle: 'AUTO',
  price: { kind: 'PROVIDER_APP' }, redirectUrl: 'https://onelink.to/pu8v9g',
};

describe('TransportPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('searches both locations and displays traffic-aware distance alongside separate auto and cab rates', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/places/search')) {
        const payload = JSON.parse(String(init?.body));
        return Response.json({ places: payload.input === 'VIT' ? [pickup] : [drop] });
      }
      if (url.endsWith('/cabs/compare')) return Response.json({
        distanceKm: 3.4, estimatedDurationMinutes: 12, routeSource: 'GOOGLE_MAPS',
        localTariffsApply: true, quotes: [cab, redAuto, rapidoAuto],
      });
      return Response.json({ quotes: [cab, redAuto] });
    });
    render(<TransportPage />);

    const origin = screen.getByRole('combobox', { name: 'Pickup' });
    const destination = screen.getByRole('combobox', { name: 'Drop-off' });
    const compare = screen.getByRole('button', { name: 'Compare fares' });
    expect(compare).toBeDisabled();

    fireEvent.change(origin, { target: { value: 'VIT' } });
    await screen.findByRole('option', { name: pickup.label });
    fireEvent.keyDown(origin, { key: 'ArrowDown' });
    fireEvent.keyDown(origin, { key: 'Enter' });
    expect(origin).toHaveValue(pickup.label);

    fireEvent.change(destination, { target: { value: 'Katpadi' } });
    fireEvent.click(await screen.findByRole('option', { name: drop.label }));
    expect(compare).toBeEnabled();
    fireEvent.click(compare);

    expect(await screen.findByText('3.4 km · about 12 min with traffic')).toBeInTheDocument();
    expect(screen.getByText('Google Maps')).toBeInTheDocument();
    expect(screen.getByText('From ₹12/km')).toBeInTheDocument();
    const comparison = fetcher.mock.calls.find(([url]) => String(url).endsWith('/cabs/compare'));
    expect(JSON.parse(String(comparison?.[1]?.body))).toEqual({ pickup, drop });

    fireEvent.click(screen.getByRole('button', { name: 'Autos' }));
    expect(screen.getByRole('heading', { name: 'Rapido · Auto' })).toBeInTheDocument();
    expect(screen.queryByText('From ₹12/km')).not.toBeInTheDocument();
    expect(screen.getByText('₹54–₹65')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open trip' })).toHaveAttribute('href', rapidoAuto.redirectUrl);
    expect(screen.getByText('Fare in app')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Red Taxi' })).toHaveAttribute('href', redAuto.redirectUrl);
    expect(screen.getByText('3.4 km · about 12 min with traffic')).toBeInTheDocument();
  });

  it('keeps provider rates and directions available when Maps search is unconfigured', async () => {
    const message = 'Google Maps is not configured for live place search and routes.';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).endsWith('/places/search')
        ? Response.json({ error: { message } }, { status: 503 })
        : Response.json({ quotes: [cab, redAuto] }));
    render(<PageLogProvider page="/dashboard/transport"><PageLogButton /><TransportPage /></PageLogProvider>);

    fireEvent.change(screen.getByRole('combobox', { name: 'Pickup' }), { target: { value: 'VIT' } });
    expect(await screen.findByText('Place search unavailable.')).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Drop-off' }), { target: { value: 'Katpadi' } });
    const directions = new URL((screen.getByRole('link', { name: 'Open Google Maps' }) as HTMLAnchorElement).href);
    expect(directions.searchParams.get('origin')).toBe('VIT');
    expect(directions.searchParams.get('destination')).toBe('Katpadi');
    expect(screen.getByText('From ₹12/km')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compare fares' })).toBeDisabled();
  });

  it('requests location on click and uses the coordinates as pickup for fares and directions', async () => {
    const coords = { latitude: 12.969253, longitude: 79.156118 };
    const gps = vi.fn((success) => success({ coords }));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: { getCurrentPosition: gps } }));
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/places/search')) return Response.json({ places: [drop] });
      if (url.endsWith('/cabs/compare')) return Response.json({
        distanceKm: 4.5, estimatedDurationMinutes: 12, routeSource: 'GOOGLE_MAPS', localTariffsApply: true, quotes: [cab],
      });
      return Response.json({ quotes: [cab] });
    });
    render(<TransportPage />);
    expect(gps).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(gps).toHaveBeenCalledOnce();
    expect(screen.getByRole('combobox', { name: 'Pickup' })).toHaveValue('Current location');

    fireEvent.change(screen.getByRole('combobox', { name: 'Drop-off' }), { target: { value: 'Katpadi' } });
    fireEvent.click(await screen.findByRole('option', { name: drop.label }));
    const directions = new URL((screen.getByRole('link', { name: 'Open Google Maps' }) as HTMLAnchorElement).href);
    expect(directions.searchParams.get('origin')).toBe('12.969253,79.156118');
    fireEvent.click(screen.getByRole('button', { name: 'Compare fares' }));

    expect(await screen.findByText('4.5 km · about 12 min with traffic')).toBeInTheDocument();
    expect(screen.getByText('Fare in app')).toBeInTheDocument();
    const comparison = fetcher.mock.calls.find(([url]) => String(url).endsWith('/cabs/compare'));
    expect(JSON.parse(String(comparison?.[1]?.body))).toEqual({
      pickup: { label: 'Current location', lat: coords.latitude, lng: coords.longitude }, drop,
    });
  });

  it('keeps the existing pickup when location permission is denied', async () => {
    const gps = vi.fn((_success, fail) => fail({ code: 1 }));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: { getCurrentPosition: gps } }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).endsWith('/places/search') ? Response.json({ places: [pickup] }) : Response.json({ quotes: [cab] }));
    render(<TransportPage />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Pickup' }), { target: { value: 'VIT' } });
    fireEvent.click(await screen.findByRole('option', { name: pickup.label }));
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByRole('status')).toHaveTextContent('Location permission is off.');
    expect(screen.getByRole('combobox', { name: 'Pickup' })).toHaveValue(pickup.label);
  });
});
