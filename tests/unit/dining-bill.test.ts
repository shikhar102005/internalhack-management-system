import { describe, expect, it } from 'vitest';
import { parseMessBillText, scanMessBillImage } from '../../src/modules/dining/dining.service.js';
import { runOcr } from '../../src/lib/ocr.js';

describe('Paid mess bill OCR parser', () => {
  it('rejects excess OCR work before starting image preparation and releases the slot after failure', async () => {
    const badImage = new Error('Invalid fixture');
    let rejectPreparation!: (reason: Error) => void;
    const preparation = new Promise<Buffer>((_resolve, reject) => { rejectPreparation = reject; });
    const first = runOcr(() => preparation, async () => undefined);
    const retry = () => runOcr(async () => { throw badImage; }, async () => undefined);
    try {
      const attempts = await Promise.allSettled(Array.from({ length: 32 }, retry));
      expect(attempts).toEqual(Array.from({ length: 32 }, () =>
        expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ statusCode: 429 }) })));
    } finally {
      rejectPreparation(badImage);
      await expect(first).rejects.toBe(badImage);
    }
    await expect(retry()).rejects.toBe(badImage);
  });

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
    expect(parsed.consumedDate).toBeNull();
    expect(parsed.warnings).toContain('Credits used were estimated from the item prices. Check the printed total.');
  });

  it('ignores the food-mall header, token, date, quantity subtotal and balance as item rows', () => {
    const parsed = parseMessBillText(`
      SRRC |
      FOOD MALL \\
      1 rs Mall >
      ILL
      Token No
      Tok No 1 B242395 10 / 12 / 2026
      Counter 22
      Items   Qty   Rate   Amount
      1. Paneer Roll   2   80.00   160.00
      Cold Coffee      1   45.00    45.00
      Total Qty 3
      Grand Total: Rs. 205.00
      Credits Left: 4,100
      Thank You
    `);
    expect(parsed).toMatchObject({
      items: ['Paneer Roll', 'Cold Coffee'], creditsUsed: 205, creditsLeft: 4100, consumedDate: '2026-12-10', warnings: [],
    });
  });

  it('leaves invalid dates, ambiguous totals and unpriced noise for manual review', () => {
    const parsed = parseMessBillText(`
      SRRC
      Token 474
      Food Mall 191
      31/02/2026
      Grand Total 100
      Net Payable 95
      Balance 4,100
    `);
    expect(parsed).toMatchObject({ items: [], consumedDate: null, creditsUsed: null, creditsLeft: 4100 });
    expect(parsed.warnings).toHaveLength(3);
  });

  it('rejects non-image input before starting an OCR worker', async () => {
    await expect(scanMessBillImage(Buffer.from('not an image').toString('base64')))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('runs OCR on a clear receipt image and returns the text and credit fields for logging', async () => {
    const { default: sharp } = await import('sharp');
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600">
      <rect width="100%" height="100%" fill="white"/>
      <g font-family="Arial, sans-serif" font-size="64" font-weight="700" fill="black">
        <text x="50" y="120">Paid Mess Receipt</text>
        <text x="50" y="220">Date: 12/12/2026</text>
        <text x="50" y="320">Masala Dosa 250</text>
        <text x="50" y="420">Credits Used: 250</text>
        <text x="50" y="520">Credits Left: 8750</text>
      </g>
    </svg>`);
    const png = await sharp(svg).png().toBuffer();
    const result = await scanMessBillImage(png.toString('base64'));
    expect(result.rawText).toContain('Masala');
    expect(result.items).toEqual(expect.arrayContaining([expect.stringMatching(/masala dosa/i)]));
    expect(result.creditsUsed).toBe(250);
    expect(result.creditsLeft).toBe(8750);
    expect(result.consumedDate).toBe('2026-12-12');
  }, 35_000);
});
