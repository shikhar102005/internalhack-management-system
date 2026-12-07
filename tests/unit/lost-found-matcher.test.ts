import { describe, expect, it } from 'vitest';
import { computeLostFoundMatchScore } from '../../src/modules/utilities/matcher.js';

describe('Lost & Found Automatic Matcher', () => {
  const baseDate = new Date('2026-12-07T10:00:00Z');

  it('produces a high confidence score for matching lost and found reports', () => {
    const lost = {
      id: 'l1',
      reporterId: 'u1',
      kind: 'LOST' as const,
      title: 'Black Sony WH-1000XM4 Headphones Case',
      description: 'Matte black Sony headphone case near PRP 214',
      category: 'ELECTRONICS',
      buildingId: 'prp-uuid',
      occurredAt: baseDate,
    };

    const found = {
      id: 'f1',
      reporterId: 'u2',
      kind: 'FOUND' as const,
      title: 'Sony WH-1000XM4 Black Headphone Case',
      description: 'Found black Sony case outside PRP 214 classroom',
      category: 'ELECTRONICS',
      buildingId: 'prp-uuid',
      occurredAt: new Date('2026-12-07T12:00:00Z'),
    };

    const score = computeLostFoundMatchScore(lost, found);
    expect(score).toBeGreaterThanOrEqual(0.65);
  });

  it('returns 0 when items have the same kind or same reporter', () => {
    const a = {
      id: 'a',
      reporterId: 'u1',
      kind: 'LOST' as const,
      title: 'Blue Wallet',
      description: 'Blue leather wallet',
      category: 'WALLET',
      buildingId: null,
      occurredAt: baseDate,
    };
    const b = { ...a, id: 'b', reporterId: 'u2' };
    const c = { ...a, id: 'c', kind: 'FOUND' as const };

    expect(computeLostFoundMatchScore(a, b)).toBe(0);
    expect(computeLostFoundMatchScore(a, c)).toBe(0);
  });
});
