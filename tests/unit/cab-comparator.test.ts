import { describe, expect, it } from 'vitest';
import { compareCabFares, getSurgeMultiplier } from '../../src/modules/transport/cab-comparator.js';

describe('Cab Fare Comparator', () => {
  const vitMainGate = { label: 'VIT Main Gate', lat: 12.9692, lng: 79.1559 };
  const katpadiStation = { label: 'Katpadi Railway Station', lat: 12.9718, lng: 79.1382 };

  it('computes distance, sorts quotes ascending, and flags lowest fare with redirect URL', () => {
    const offPeak = new Date(2026, 11, 7, 14, 0, 0); // 14:00 local -> 1.0x
    const result = compareCabFares(vitMainGate, katpadiStation, offPeak);

    expect(result.distanceKm).toBeGreaterThan(1.5);
    expect(result.quotes.length).toBeGreaterThanOrEqual(4);
    expect(result.lowestQuote.isLowest).toBe(true);
    expect(result.lowestQuote.estimatedFareInr).toBe(result.quotes[0]!.estimatedFareInr);

    for (let i = 1; i < result.quotes.length; i++) {
      expect(result.quotes[i]!.estimatedFareInr).toBeGreaterThanOrEqual(
        result.quotes[i - 1]!.estimatedFareInr
      );
      expect(result.quotes[i]!.isLowest).toBe(false);
    }

    const uber = result.quotes.find((q) => q.provider === 'Uber');
    expect(uber?.redirectUrl).toContain('m.uber.com');
  });

  it('applies higher surge multiplier during peak commute hours', () => {
    const peak = new Date(2026, 11, 7, 9, 0, 0);
    const lateNight = new Date(2026, 11, 7, 23, 0, 0);
    const midday = new Date(2026, 11, 7, 13, 0, 0);

    expect(getSurgeMultiplier(midday)).toBe(1.0);
    expect(getSurgeMultiplier(peak)).toBe(1.2);
    expect(getSurgeMultiplier(lateNight)).toBe(1.25);
  });
});
