import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Camera, FileText, Receipt, Wallet } from 'lucide-react';
import {
  apiRequest,
  type MessCreditUsageLogRecord,
  type MonthlyCreditSummary,
  type ScannedMessBillResult,
  type StoredSession,
} from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';
import { dashboardError } from './DashboardPage.tsx';

interface CreditManagementPanelProps {
  session: StoredSession | null;
  revision: number;
  onUpdated: (message: string, isError?: boolean) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Unable to read bill photo.'));
    reader.readAsDataURL(file);
  });
}

function formatReadableDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function CreditManagementPanel({
  session,
  revision,
  onUpdated,
}: CreditManagementPanelProps) {
  const [totalCreditsInput, setTotalCreditsInput] = useState('');
  const [savingTotal, setSavingTotal] = useState(false);

  const [entryMode, setEntryMode] = useState<'scan' | 'manual'>('scan');
  const [scanning, setScanning] = useState(false);
  const [savingUsage, setSavingUsage] = useState(false);
  const [consumedDate, setConsumedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [itemsText, setItemsText] = useState('');
  const [creditsUsedInput, setCreditsUsedInput] = useState('');
  const [scannedInfo, setScannedInfo] = useState<ScannedMessBillResult | null>(null);

  const summaryResource = useDashboardResource<MonthlyCreditSummary>(
    session ? '/api/v1/dining/mess-credits/summary' : '',
    revision
  );
  const usageResource = useDashboardResource<{ logs: MessCreditUsageLogRecord[] }>(
    session ? '/api/v1/dining/mess-credits/usage' : '',
    revision
  );

  const totalCredits = summaryResource.data?.totalCredits ?? 0;
  const remainingCredits = summaryResource.data?.remainingCredits ?? 0;
  const logs = session ? (usageResource.data?.logs ?? []) : [];

  if (!session) {
    return (
      <div className="dash-card space-y-3">
        <div className="dash-row">
          <Wallet aria-hidden="true" />
          <h2>Credit Management</h2>
        </div>
        <p className="dash-meta">
          Sign in to set your monthly credits, scan bills, and track date-wise meal history.
        </p>
        <Link className="dash-button dash-primary" to="/login">
          Sign in to manage credits
        </Link>
      </div>
    );
  }

  async function handleSaveTotalCredits(e: React.FormEvent) {
    e.preventDefault();
    if (savingTotal) return;
    const parsed = Number(totalCreditsInput);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 9000) {
      onUpdated('Total credits must be a whole number between 1 and 9000.', true);
      return;
    }
    setSavingTotal(true);
    try {
      await apiRequest('/api/v1/dining/mess-credits/monthly-total', {
        method: 'PUT',
        body: JSON.stringify({ totalCredits: parsed }),
      });
      setTotalCreditsInput('');
      onUpdated(`Monthly total credits saved (${parsed}). It will renew on the 1st of every month.`);
    } catch (err) {
      onUpdated(dashboardError(err, 'Unable to save monthly total credits.'), true);
    } finally {
      setSavingTotal(false);
    }
  }

  async function handleBillPhotoSelected(file: File | null) {
    if (!file || scanning) return;
    if (file.size < 1 || file.size > 5 * 1024 * 1024) {
      onUpdated('Bill photo must be a valid image up to 5 MB.', true);
      return;
    }
    setScanning(true);
    setScannedInfo(null);
    try {
      const imageBase64 = await readFileAsDataUrl(file);
      const scanned = await apiRequest<ScannedMessBillResult>(
        '/api/v1/dining/mess-credits/usage/scan-bill',
        {
          method: 'POST',
          body: JSON.stringify({ imageBase64 }),
        }
      );
      setScannedInfo(scanned);
      if (scanned.items.length > 0) {
        setItemsText(scanned.items.join(', '));
      }
      if (scanned.creditsUsed !== null) {
        setCreditsUsedInput(String(scanned.creditsUsed));
      }
      if (scanned.consumedDate) {
        setConsumedDate(scanned.consumedDate);
      }
      onUpdated('Bill scanned. Review the extracted items and click Save & Deduct Credits.');
    } catch (err) {
      onUpdated(dashboardError(err, 'Could not scan bill photo.'), true);
    } finally {
      setScanning(false);
    }
  }

  async function handleSaveUsage(e: React.FormEvent) {
    e.preventDefault();
    if (savingUsage) return;
    const items = itemsText
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const creditsUsed = Number(creditsUsedInput);
    if (items.length === 0) {
      onUpdated('Enter at least one food item eaten.', true);
      return;
    }
    if (!Number.isInteger(creditsUsed) || creditsUsed < 1 || creditsUsed > 9000) {
      onUpdated('Credits used must be at least 1.', true);
      return;
    }

    setSavingUsage(true);
    try {
      const result = await apiRequest<{
        log: MessCreditUsageLogRecord;
        summary: MonthlyCreditSummary;
      }>('/api/v1/dining/mess-credits/usage', {
        method: 'POST',
        body: JSON.stringify({
          consumedDate,
          items,
          creditsUsed,
          source: entryMode === 'scan' && scannedInfo ? 'BILL_SCAN' : 'MANUAL',
          ...(scannedInfo?.rawText ? { rawBillText: scannedInfo.rawText.slice(0, 4000) } : {}),
        }),
      });
      setItemsText('');
      setCreditsUsedInput('');
      setScannedInfo(null);
      onUpdated(
        `Deducted ${creditsUsed} credits. Remaining balance: ${result.summary.remainingCredits} credits.`
      );
    } catch (err) {
      onUpdated(dashboardError(err, 'Unable to save meal usage.'), true);
    } finally {
      setSavingUsage(false);
    }
  }

  return (
    <div className="space-y-4">
      {totalCredits === 0 ? (
        <form className="dash-card dash-form" onSubmit={(e) => void handleSaveTotalCredits(e)}>
          <div className="dash-row">
            <Wallet aria-hidden="true" />
            <h2>One-Time Monthly Credit Setup</h2>
          </div>
          <p className="dash-meta">
            Enter your monthly Paid Mess total credits once. It will automatically renew to this
            value on the 1st of every month across all blocks.
          </p>
          <div className="dash-form-fields">
            <label>
              <span>Total Monthly Credits</span>
              <input
                type="number"
                min={1}
                max={9000}
                value={totalCreditsInput}
                onChange={(e) => setTotalCreditsInput(e.target.value)}
                placeholder="e.g. 4500"
                aria-label="Set total credits"
                required
              />
            </label>
          </div>
          <div className="dash-row">
            <button type="submit" className="dash-button dash-primary" disabled={savingTotal}>
              {savingTotal ? 'Saving...' : 'Save Total Credits'}
            </button>
          </div>
        </form>
      ) : (
        <div className="dash-card">
          <div className="dash-row dash-between">
            <div className="dash-row">
              <Wallet aria-hidden="true" />
              <h2>Monthly Credit Balance</h2>
            </div>
            <span className="dash-chip dash-chip-good">
              {remainingCredits} / {totalCredits} credits left
            </span>
          </div>
          <p className="dash-meta">
            Usable across all block Paid Messes · Auto-renews to {totalCredits} on the 1st of every
            month.
          </p>
        </div>
      )}

      <form className="dash-card dash-form" onSubmit={(e) => void handleSaveUsage(e)}>
        <div className="dash-row dash-between">
          <div className="dash-row">
            <Receipt aria-hidden="true" />
            <h2>Log Bill &amp; Deduct Credits</h2>
          </div>
          <div className="dash-row">
            <button
              type="button"
              onClick={() => setEntryMode('scan')}
              className={`dash-button${entryMode === 'scan' ? ' dash-primary' : ''}`}
            >
              <Camera aria-hidden="true" />
              <span>Upload Bill Photo</span>
            </button>
            <button
              type="button"
              onClick={() => setEntryMode('manual')}
              className={`dash-button${entryMode === 'manual' ? ' dash-primary' : ''}`}
            >
              <FileText aria-hidden="true" />
              <span>Add Manually</span>
            </button>
          </div>
        </div>

        {entryMode === 'scan' && (
          <div className="space-y-2">
            <div className="dash-row" style={{ flexWrap: 'wrap' }}>
              <label className="dash-button" style={{ cursor: 'pointer' }}>
                <Camera aria-hidden="true" />
                <span>{scanning ? 'Scanning bill...' : 'Choose / Click Bill Photo'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Upload paid mess bill photo"
                  disabled={scanning}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    void handleBillPhotoSelected(file);
                  }}
                  className="sr-only"
                />
              </label>
              {scannedInfo?.creditsLeft !== null && scannedInfo?.creditsLeft !== undefined && (
                <span className="dash-chip">
                  Bill shows {scannedInfo.creditsLeft} credits left
                </span>
              )}
            </div>
            {scannedInfo?.rawText && (
              <p className="dash-meta">
                OCR detected {scannedInfo.items.length} item(s). Review or edit below before saving.
              </p>
            )}
          </div>
        )}

        <div className="dash-form-fields">
          <label>
            <span>Date</span>
            <input
              type="date"
              value={consumedDate}
              onChange={(e) => setConsumedDate(e.target.value)}
              aria-label="Consumption date"
              required
            />
          </label>
          <label>
            <span>Credits Used</span>
            <input
              type="number"
              min={1}
              max={9000}
              value={creditsUsedInput}
              onChange={(e) => setCreditsUsedInput(e.target.value)}
              placeholder="e.g. 120"
              aria-label="Credits used"
              required
            />
          </label>
          <label>
            <span>Items Eaten (comma-separated)</span>
            <input
              type="text"
              value={itemsText}
              onChange={(e) => setItemsText(e.target.value)}
              placeholder="e.g. Masala Dosa, Cold Coffee, Idli"
              aria-label="Items eaten"
              required
            />
          </label>
        </div>

        <div className="dash-row">
          <button
            type="submit"
            className="dash-button dash-primary"
            disabled={totalCredits === 0 || savingUsage || scanning}
          >
            {savingUsage
              ? 'Saving...'
              : entryMode === 'scan'
                ? 'Save & Deduct Credits'
                : 'Deduct & Save Entry'}
          </button>
        </div>
      </form>

      <div className="dash-card space-y-3">
        <div className="dash-row dash-between">
          <div className="dash-row">
            <Calendar aria-hidden="true" />
            <h3>Date-Wise Meal &amp; Credit History</h3>
          </div>
          <span className="dash-chip">{logs.length} entry(s)</span>
        </div>

        {usageResource.loading ? (
          <p className="dash-meta">Loading credit history...</p>
        ) : logs.length === 0 ? (
          <p className="dash-meta">No meal bills logged yet.</p>
        ) : (
          <div className="space-y-2">
            {logs.map((entry) => (
              <div
                key={entry.id}
                className="dash-row dash-between"
                style={{ alignItems: 'flex-start' }}
              >
                <div>
                  <strong>{formatReadableDate(entry.consumedDate)}</strong>
                  <p>{entry.items.join(', ')}</p>
                </div>
                <div className="dash-row">
                  <span className="dash-chip dash-chip-warn">-{entry.creditsUsed} credits</span>
                  <span className="dash-chip dash-chip-good">{entry.remainingCredits} left</span>
                  <span className="dash-chip">
                    {entry.source === 'BILL_SCAN' ? 'Bill Scan' : 'Manual'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
