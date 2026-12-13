const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ISO_DATE = /\b(20\d{2})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})\b/;
const INDIAN_DATE = /\b(\d{1,2})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(20\d{2})\b/;
const TEXT_DATE = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\s*,?\s*(20\d{2})\b/i;
const AMOUNT = String.raw`(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)`;
const priceAtEnd = new RegExp(String.raw`(?:\s+|[:|–-])${AMOUNT}\s*$`, 'i');
const debit = /^(?:credits?\s*(?:used|spent|debited|deducted)|(?:debited|deducted)\s*(?:credits?)?|amount\s*(?:debited|paid))\b/i;
const total = /^(?:grand\s*total|net\s*(?:total|amount|payable)|(?:bill|payable)\s*(?:amount|total)|total\s*(?:amount|credits?|payable)?)(?!\s*(?:qty|quantity|items?|tax|savings)\b)\b/i;
const balance = /^(?:total\s+)?(?:(?:credits?\s*)?(?:left|remaining|balance|available)(?:\s*credits?)?|credits?\s*(?:left|remaining|balance|available))\b/i;
const header = /\b(?:items?|particulars?|description|products?)\b.*\b(?:qty|quantity|rate|price|amount|total)\b/i;
const metadata = /^(?:srrc\b|food\s*mall\b|(?:\d+\s*)?(?:rs\s*)?mall\b|i[lI1]{1,3}$|vit\b|(?:[lkft][- ]+block\s+)?paid\s*mess\b|(?:tok(?:en)?|bill|receipt|invoice|order|reg(?:istration)?|serial|counter|cashier|date|time|student|customer|payment|transaction|gstin|tax|cgst|sgst|gst|subtotal|sub-total|discount|round\s*off|thank|total)\b)/i;

function dateValue(year: string, month: string | number, day: string): string | null {
  const iso = [year, String(month).padStart(2, '0'), day.padStart(2, '0')].join('-');
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function billDate(text: string): string | null {
  const iso = text.match(ISO_DATE);
  if (iso) return dateValue(iso[1]!, iso[2]!, iso[3]!);
  const indian = text.match(INDIAN_DATE);
  if (indian) return dateValue(indian[3]!, indian[2]!, indian[1]!);
  const words = text.match(TEXT_DATE);
  if (!words) return null;
  return dateValue(words[3]!, MONTHS.indexOf(words[2]!.slice(0, 3).toLowerCase()) + 1, words[1]!);
}

function amount(value: string): number {
  if (value.includes(',') && !/^\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d{1,2})?$/.test(value)) return NaN;
  const normalized = value.replaceAll(',', '');
  return Number(normalized);
}

function readLabeledAmount(line: string, label: RegExp, next?: string): number | null {
  const match = line.match(label);
  if (!match) return null;
  const suffix = line.slice(match[0].length).replace(/^[ \t:|=–-]+/, '');
  const value = new RegExp('^' + AMOUNT + '\\s*(?:credits?)?\\s*$', 'i').exec(suffix || next || '')?.[1];
  const reading = value ? amount(value) : NaN;
  return Number.isFinite(reading) ? reading : null;
}

function itemRow(line: string) {
  if (metadata.test(line) || ISO_DATE.test(line) || INDIAN_DATE.test(line) || TEXT_DATE.test(line) ||
      /\b\d{1,2}:\d{2}\b/.test(line) || /\b(?:tok(?:en)?\s*(?:no|#)|food\s*mall|gstin|https?)\b/i.test(line)) return null;

  const row = line.replace(/^(?:\d{1,2}[.)]?\s+|[•*]\s*)/, '');
  const price = priceAtEnd.exec(row);
  if (!price) return null;
  const name = row.slice(0, price.index)
    .replace(/(?:\s+(?:\d+(?:\.\d{1,2})?|x\d+|×\s*\d+|₹|rs\.?)){1,3}\s*$/i, '')
    .replace(/[\s|:–—-]+$/, '')
    .trim();
  const cost = amount(price[1]!);
  if (name.length < 3 || name.length > 120 || !/\p{L}{3}/u.test(name) || !Number.isFinite(cost) || cost > 9000) return null;
  return { name, cost };
}

function creditValue(values: number[], min: number): number | null {
  const distinct = [...new Set(values)];
  const value = distinct[0];
  return distinct.length === 1 && value !== undefined && Number.isInteger(value) && value >= min && value <= 9000
    ? value : null;
}

export function parseMessBillText(rawText: string) {
  const lines = rawText.normalize('NFKC').split(/\r?\n/)
    .map(line => line.replace(/[^\S\r\n]+/g, ' ').replace(/^[|\\> ]+|[|\\> ]+$/g, '').trim())
    .filter(Boolean);
  const itemHeader = lines.findIndex(line => header.test(line));
  const rows: NonNullable<ReturnType<typeof itemRow>>[] = [];
  const debits: number[] = [];
  const totals: number[] = [];
  const balances: number[] = [];
  let ended = false;

  for (const [index, line] of lines.entries()) {
    if (header.test(line)) continue;
    const kind = debit.test(line) ? debit : balance.test(line) ? balance : total.test(line) ? total : null;
    if (kind) {
      const value = readLabeledAmount(line, kind, lines[index + 1]);
      if (value !== null) {
        const readings = kind === debit ? debits : kind === total ? totals : balances;
        readings.push(value);
        if (index > itemHeader && (rows.length || itemHeader !== -1)) ended = true;
      }
      continue;
    }
    if (ended || index <= itemHeader) continue;
    const row = itemRow(line);
    if (row) rows.push(row);
  }

  const items = rows.map(row => row.name);
  const sum = rows.reduce((value, row) => value + row.cost, 0);
  const readings = debits.length ? debits : totals;
  const creditsUsed = creditValue(readings.length ? readings : [sum], 1);
  const creditsLeft = creditValue(balances, 0);
  const consumedDate = lines.map(billDate).find(date => date !== null) ?? null;
  const warnings: string[] = [];
  if (!items.length) warnings.push('No food items could be read. Enter the items from your bill.');
  if (creditsUsed === null) warnings.push('Credits used could not be confirmed. Check the printed total.');
  else if (!readings.length) warnings.push('Credits used were estimated from the item prices. Check the printed total.');
  else if (items.length && Math.abs(sum - creditsUsed) > 0.01) warnings.push('The item prices differ from the printed total. Review the items and credits.');
  if (!consumedDate) warnings.push('The bill date could not be read. Enter it before saving.');
  if (items.length > 30) warnings.push('Review the detected items before saving. A bill can contain up to 30 items.');
  return { items, creditsUsed, creditsLeft, consumedDate, warnings };
}
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { Errors } from '../../lib/errors.js';


const require = createRequire(import.meta.url);
const englishData = join(dirname(require.resolve('@tesseract.js-data/eng')), '4.0.0_best_int');
let scanRunning = false;
type OcrWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let workerPromise: Promise<OcrWorker> | null = null;

async function getOcrWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = import('tesseract.js').then(({ createWorker, OEM }) =>
      createWorker('eng', OEM.LSTM_ONLY, { langPath: englishData, cacheMethod: 'none' })
    ).catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

async function prepareBillImage(imageBase64: string) {
  const payload = imageBase64.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '');
  if (payload.length > Math.ceil(5 * 1024 * 1024 / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    throw Errors.badRequest('Choose a JPEG, PNG or WebP bill photo up to 5 MB.');
  }
  const buffer = Buffer.from(payload, 'base64');
  if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
    throw Errors.badRequest('Choose a JPEG, PNG or WebP bill photo up to 5 MB.');
  }
  try {
    const input = sharp(buffer, { limitInputPixels: 20_000_000 });
    const { format } = await input.metadata();
    if (format !== 'jpeg' && format !== 'png' && format !== 'webp') throw new Error('Unsupported image');
    return await input.autoOrient().flatten({ background: '#fff' })
      .resize({ width: 1600, height: 2600, fit: 'inside' }).grayscale().normalise().png().toBuffer();
  } catch {
    throw Errors.badRequest('Choose a readable JPEG, PNG or WebP bill photo.');
  }
}

export async function scanMessBillImage(imageBase64: string) {
  if (scanRunning) throw Errors.tooManyRequests('Another bill is being scanned. Try again in a moment.');
  scanRunning = true;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const scan = async () => {
      const image = await prepareBillImage(imageBase64);
      const { PSM } = await import('tesseract.js');
      const recognizer = await getOcrWorker();
      async function recognize(psm: typeof PSM.SINGLE_BLOCK | typeof PSM.AUTO) {
        await recognizer.setParameters({
          tessedit_pageseg_mode: psm,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        });
        const { data } = await recognizer.recognize(image, { rotateAuto: true });
        const rawText = data.text.trim().slice(0, 4000);
        return { rawText, ...parseMessBillText(rawText), confidence: data.confidence };
      }
      const score = (result: Awaited<ReturnType<typeof recognize>>) =>
        (result.consumedDate ? 2 : 0) + (result.creditsUsed !== null ? 3 : 0) +
        (result.creditsLeft !== null ? 1 : 0) + Math.min(result.items.length, 8) - result.warnings.length;
      let result = await recognize(PSM.SINGLE_BLOCK);
      if (result.warnings.length || result.confidence < 70) {
        const alternative = await recognize(PSM.AUTO);
        if (score(alternative) > score(result) ||
            (score(alternative) === score(result) && alternative.confidence > result.confidence)) result = alternative;
      }
      const { confidence: _confidence, ...scanResult } = result;
      return scanResult;
    };
    const scanPromise = scan();
    const timeout = new Promise<never>((_, reject) => {
      deadline = setTimeout(() => {
        const activeWorker = workerPromise;
        workerPromise = null;
        void activeWorker?.then(worker => worker.terminate()).catch(() => undefined);
        reject(Errors.serviceUnavailable('The bill scan timed out. Try a clearer photo or enter the bill manually.'));
      }, 25_000);
    });
    return await Promise.race([scanPromise, timeout]);
  } finally {
    clearTimeout(deadline);
    scanRunning = false;
  }
}
