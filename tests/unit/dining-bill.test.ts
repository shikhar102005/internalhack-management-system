import { describe, expect, it } from 'vitest';
import { parseMessBillText } from '../../src/modules/dining/dining.service.js';

describe('Paid mess bill OCR parser', () => {
  it('extracts eaten items, credits used, credits left, and bill date', () => {
    const sample = `
      L-Block Paid Mess
      Date: 3rd November 2026
      Masala Dosa 60
      Cold Coffee 45
      Idli Sambar 35
      Credits Used: 140
      Credits Left: 1060
      Thank You
    `;

    const parsed = parseMessBillText(sample);
    expect(parsed.consumedDate).toBe('2026-11-03');
    expect(parsed.creditsUsed).toBe(140);
    expect(parsed.creditsLeft).toBe(1060);
    expect(parsed.items).toEqual(['Masala Dosa', 'Cold Coffee', 'Idli Sambar']);
  });

  it('sums item prices when no explicit total line is present', () => {
    const sample = `
      Paneer Roll 80
      Lemonade 30
    `;
    const parsed = parseMessBillText(sample);
    expect(parsed.items).toEqual(['Paneer Roll', 'Lemonade']);
    expect(parsed.creditsUsed).toBe(110);
  });
});
