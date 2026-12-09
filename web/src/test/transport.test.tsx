import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TransportPage } from '../pages/TransportPage.tsx';

describe('TransportPage Vellore cab comparison', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders 4 Vellore cab cards at a time with Maya Call Taxi, Red Taxi, and Rapido', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });

    const quotes = [
      { provider: 'Rapido', rideTier: 'Bike', estimatedFareInr: 52, fareRangeInr: { min: 49, max: 57 }, etaMinutes: 5, surgeMultiplier: 1, redirectUrl: 'https://www.rapido.bike/', pricingSource: 'ESTIMATED_TARIFF', isLowest: true },
      { provider: 'Red Taxi', rideTier: 'Bike Taxi', estimatedFareInr: 60, fareRangeInr: { min: 56, max: 66 }, etaMinutes: 6, surgeMultiplier: 1, redirectUrl: 'https://www.redtaxi.co.in/vellore-bike-taxi', pricingSource: 'LIVE_WEBSITE', isLowest: false },
      { provider: 'Rapido', rideTier: 'Auto', estimatedFareInr: 80, fareRangeInr: { min: 75, max: 88 }, etaMinutes: 6, surgeMultiplier: 1, redirectUrl: 'https://www.rapido.bike/', pricingSource: 'ESTIMATED_TARIFF', isLowest: false },
      { provider: 'Red Taxi', rideTier: 'Red Mini', estimatedFareInr: 86, fareRangeInr: { min: 81, max: 95 }, etaMinutes: 7, surgeMultiplier: 1, redirectUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore', pricingSource: 'LIVE_WEBSITE', isLowest: false },
      { provider: 'Red Taxi', rideTier: 'Red Sedan', estimatedFareInr: 108, fareRangeInr: { min: 102, max: 119 }, etaMinutes: 8, surgeMultiplier: 1, redirectUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore', pricingSource: 'LIVE_WEBSITE', isLowest: false },
      { provider: 'Maya Call Taxi', rideTier: 'Wagon R / Swift (Non-A/C)', estimatedFareInr: 120, fareRangeInr: { min: 120, max: 132 }, etaMinutes: 12, surgeMultiplier: 1, redirectUrl: 'https://mayacalltaxi.com/', pricingSource: 'LIVE_WEBSITE', isLowest: false },
      { provider: 'Maya Call Taxi', rideTier: 'Wagon R / Swift (A/C)', estimatedFareInr: 120, fareRangeInr: { min: 120, max: 132 }, etaMinutes: 12, surgeMultiplier: 1, redirectUrl: 'https://mayacalltaxi.com/', pricingSource: 'LIVE_WEBSITE', isLowest: false },
      { provider: 'Maya Call Taxi', rideTier: 'Tavera / Xylo (A/C)', estimatedFareInr: 300, fareRangeInr: { min: 300, max: 330 }, etaMinutes: 15, surgeMultiplier: 1, redirectUrl: 'https://mayacalltaxi.com/', pricingSource: 'LIVE_WEBSITE', isLowest: false },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/transport/cabs/compare')) {
        return new Response(
          JSON.stringify({
            distanceKm: 2.48,
            estimatedDurationMinutes: 9,
            lowestQuote: quotes[0],
            quotes,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ routes: [] }), { status: 200 });
    });

    render(
      <MemoryRouter>
        <TransportPage />
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Red Taxi · Red Mini' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rapido · Bike' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Red Taxi · Bike Taxi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rapido · Auto' })).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.queryByText(/Uber|Ola/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next Cab fare page' }));
    expect(screen.getByRole('heading', { name: 'Maya Call Taxi · Wagon R / Swift (A/C)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Maya Call Taxi · Tavera / Xylo (A/C)' })).toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  });
});
