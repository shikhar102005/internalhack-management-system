import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, FileSearch, Play, ShieldAlert, Upload } from 'lucide-react';
import { apiRequest, getStoredSession, type VtopStatusResponse } from '../lib/api.ts';
import { DashboardPage, DashboardPages, dashboardError } from '../components/DashboardPage.tsx';

type VenueType = 'ACADEMIC' | 'LAB' | 'AUDITORIUM' | 'LIBRARY' | 'OTHER';

interface ScannedPreview {
  school?: string;
  faculty: string;
  venueType: VenueType;
  venue: string;
  workRelatedTo: string;
  briefDetail: string;
  fromDate: string;
  toDate: string;
  fromTime: string;
  toTime: string;
  rawText: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  scannerEngine: string;
}

interface NsFillResponse {
  ok: boolean;
  status: 'SUBMITTED' | 'DRAFT' | 'FAILED';
  message: string;
  portalMessage?: string;
  sessionExpired?: boolean;
  durationMs: number;
  filledFields: string[];
  submissionId: string;
}

interface SubmissionRecord {
  id: string;
  status: string;
  createdAt: string;
  filledData: Record<string, unknown>;
  template?: { code: string; title: string };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(file);
  });
}

export function NsAutofillPage() {
  const session = getStoredSession();
  const today = new Date().toISOString().slice(0, 10);

  const [vtopConnected, setVtopConnected] = useState<boolean | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [imageName, setImageName] = useState('');
  const [scanning, setScanning] = useState(false);
  const [filling, setFilling] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [confidence, setConfidence] = useState<'HIGH' | 'MEDIUM' | 'LOW' | null>(null);
  const [rawText, setRawText] = useState('');

  const [school, setSchool] = useState('');
  const [faculty, setFaculty] = useState('');
  const [venueType, setVenueType] = useState<VenueType>('ACADEMIC');
  const [venue, setVenue] = useState('');
  const [workRelatedTo, setWorkRelatedTo] = useState('');
  const [briefDetail, setBriefDetail] = useState('');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [fromTime, setFromTime] = useState('20:00');
  const [toTime, setToTime] = useState('23:30');
  const [targetUrl, setTargetUrl] = useState('');
  const [portalMessage, setPortalMessage] = useState('');
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);

  async function loadContext() {
    if (!getStoredSession()) return;
    try {
      const [statusRes, subRes] = await Promise.all([
        apiRequest<VtopStatusResponse>('/api/v1/integration/vtop/status').catch(() => null),
        apiRequest<{ submissions: SubmissionRecord[] }>('/api/v1/integration/forms/submissions').catch(
          () => ({ submissions: [] })
        ),
      ]);
      if (statusRes) setVtopConnected(statusRes.hasActiveSession ?? statusRes.connected);
      setSubmissions(subRes.submissions);
    } catch {
      // Non-critical if backend offline
    }
  }

  useEffect(() => {
    void loadContext();
  }, [session?.user.id]);

  async function handleImagePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setError('Please choose a PNG, JPG, or WebP notice photo.');
      return;
    }
    setError('');
    setNotice('');
    setImageName(file.name);
    const dataUrl = await readFileAsDataUrl(file);
    setImageDataUrl(dataUrl);
  }

  async function handleScanImage() {
    if (!session || !imageDataUrl || scanning) return;
    setScanning(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ preview: ScannedPreview }>('/api/v1/integration/ns/scan', {
        method: 'POST',
        body: JSON.stringify({ imageDataUrl }),
      });
      const p = res.preview;
      setSchool(p.school ?? '');
      setFaculty(p.faculty);
      setVenueType(p.venueType);
      setVenue(p.venue);
      setWorkRelatedTo(p.workRelatedTo);
      setBriefDetail(p.briefDetail);
      setFromDate(p.fromDate);
      setToDate(p.toDate);
      setFromTime(p.fromTime);
      setToTime(p.toTime);
      setRawText(p.rawText);
      setConfidence(p.confidence);
      setNotice(
        `Scanned "${imageName}" (${p.confidence} confidence via ${p.scannerEngine}). Review the preview below and press Fill Form via Playwright.`
      );
    } catch (err: unknown) {
      setError(dashboardError(err, 'Failed to scan notice photo.'));
    } finally {
      setScanning(false);
    }
  }

  async function handlePlaywrightFill(e: FormEvent) {
    e.preventDefault();
    if (!session || filling) return;
    setFilling(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<NsFillResponse>('/api/v1/integration/ns/fill', {
        method: 'POST',
        body: JSON.stringify({
          ...(school.trim() ? { school: school.trim() } : {}),
          faculty: faculty.trim(),
          venueType,
          venue: venue.trim() || undefined,
          workRelatedTo: workRelatedTo.trim(),
          briefDetail: briefDetail.trim(),
          fromDate,
          toDate,
          fromTime,
          toTime,
          ...(targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}),
          submit: true,
        }),
      });
      if (res.ok) {
        setPortalMessage(res.portalMessage ?? '');
        setNotice(
          `Success (${res.status}) in ${res.durationMs}ms — filled ${res.filledFields.join(', ')}. Notification sent to Alerts & Account.`
        );
      } else {
        setPortalMessage(res.portalMessage ?? '');
        if (res.sessionExpired) {
          setVtopConnected(false);
        }
        setError(`${res.message} (Notification sent to Alerts & Account)`);
      }
      await loadContext();
    } catch (err: unknown) {
      setError(dashboardError(err, 'Playwright autofill failed.'));
    } finally {
      setFilling(false);
    }
  }

  return (
    <DashboardPage
      title="NS Late Hour Autofill"
      icon={Clock}
      color="blue"
      action={
        !session ? (
          <Link to="/login" className="dash-button dash-primary">
            Sign in to autofill
          </Link>
        ) : vtopConnected === false ? (
          <Link to="/dashboard/notifications" className="dash-button">
            Connect VTOP session
          </Link>
        ) : undefined
      }
    >
      {error && (
        <div role="alert" className="dash-feedback dash-error dash-row dash-between">
          <div className="dash-row">
            <ShieldAlert aria-hidden="true" />
            <span>{error}</span>
          </div>
          {(vtopConnected === false || /Access Denied|expired|Reconnect VTOP/i.test(error)) && (
            <Link
              to="/dashboard/notifications"
              className="dash-button"
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              Reconnect VTOP
            </Link>
          )}
        </div>
      )}
      {notice && (
        <div className="dash-feedback dash-row">
          <CheckCircle2 aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      {portalMessage && (
        <div className="dash-feedback dash-row">
          <ShieldAlert aria-hidden="true" />
          <span>
            <strong>VTOP Portal Message:</strong> {portalMessage}
          </span>
        </div>
      )}

      <div className="dash-panel">
        <div className="dash-cards">
          <section className="dash-card dash-form">
            <header className="dash-row dash-between">
              <div className="dash-row">
                <Upload aria-hidden="true" />
                <h2>1. Upload Notice / Poster Photo</h2>
              </div>
              {confidence && (
                <span
                  className={`dash-chip ${confidence === 'HIGH' ? 'dash-chip-good' : 'dash-chip-warn'
                    }`}
                >
                  OCR: {confidence}
                </span>
              )}
            </header>
            <p className="dash-meta">
              Upload a poster or permission letter photo. OCR extracts the faculty, venue, event,
              dates, and timings for live preview before Playwright fills the form.
            </p>
            <label>
              <span>Notice image (PNG, JPG, WebP)</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleImagePick(e)}
              />
            </label>
            {imageDataUrl && (
              <img
                src={imageDataUrl}
                alt="Uploaded NS notice preview"
                className="max-h-44 w-full border-2 border-[#111] bg-white object-contain"
              />
            )}
            <div className="dash-form-actions">
              <button
                type="button"
                disabled={!session || !imageDataUrl || scanning}
                onClick={() => void handleScanImage()}
                className="dash-button dash-primary"
              >
                <FileSearch aria-hidden="true" />
                <span>{scanning ? 'Scanning Photo…' : 'Scan Photo & Extract Fields'}</span>
              </button>
            </div>
            {rawText && (
              <details className="dash-meta">
                <summary className="cursor-pointer font-semibold">View scanned OCR text</summary>
                <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap border border-[#111] bg-white p-2 text-xs">
                  {rawText}
                </pre>
              </details>
            )}
          </section>

          <form onSubmit={(e) => void handlePlaywrightFill(e)} className="dash-card dash-form">
            <header className="dash-row dash-between">
              <div className="dash-row">
                <Play aria-hidden="true" />
                <h2>2. Preview &amp; Fill via Playwright</h2>
              </div>
              <span className={`dash-chip ${vtopConnected ? 'dash-chip-good' : 'dash-chip-warn'}`}>
                {vtopConnected ? 'VTOP Session Ready' : 'Connect VTOP Recommended'}
              </span>
            </header>

            <div className="dash-form-fields">
              <label>
                <span>Faculty / Coordinator</span>
                <input
                  type="text"
                  required
                  value={faculty}
                  onChange={(e) => setFaculty(e.target.value)}
                  placeholder="Dr. Kavitha Nair"
                />
              </label>

              <label>
                <span>Venue Type</span>
                <select
                  value={venueType}
                  onChange={(e) => setVenueType(e.target.value as VenueType)}
                >
                  <option value="ACADEMIC">Academic Block</option>
                  <option value="LAB">Laboratory</option>
                  <option value="AUDITORIUM">Auditorium / Hall</option>
                  <option value="LIBRARY">Library</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>

              <label>
                <span>Venue / Room</span>
                <input
                  type="text"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="SJT-404"
                />
              </label>

              <label>
                <span>Work Related To</span>
                <input
                  type="text"
                  required
                  value={workRelatedTo}
                  onChange={(e) => setWorkRelatedTo(e.target.value)}
                  placeholder="IEEE CS Hackathon"
                />
              </label>

              <label>
                <span>From Date</span>
                <input
                  type="date"
                  required
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                />
              </label>

              <label>
                <span>To Date</span>
                <input
                  type="date"
                  required
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </label>

              <label>
                <span>From Time</span>
                <input
                  type="time"
                  required
                  value={fromTime}
                  onChange={(e) => setFromTime(e.target.value)}
                />
              </label>

              <label>
                <span>To Time</span>
                <input
                  type="time"
                  required
                  value={toTime}
                  onChange={(e) => setToTime(e.target.value)}
                />
              </label>
            </div>

            <label>
              <span>Brief Detail</span>
              <textarea
                rows={2}
                required
                value={briefDetail}
                onChange={(e) => setBriefDetail(e.target.value)}
                placeholder="Summary extracted from notice"
              />
            </label>

            <label>
              <span>Target Form URL (optional — defaults to VTOP Late Hour Portal)</span>
              <input
                type="url"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://vtop.vit.ac.in/vtop/content"
              />
            </label>

            <div className="dash-form-actions">
              <button
                type="submit"
                disabled={!session || filling || !faculty.trim() || !workRelatedTo.trim() || !briefDetail.trim()}
                className="dash-button dash-primary"
              >
                <Play aria-hidden="true" />
                <span>{filling ? 'Playwright Filling Form…' : 'Fill Form via Playwright'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="dash-panel">
        <div className="dash-row dash-between">
          <h2>Recent Autofill Submissions</h2>
          <span className="dash-chip">{submissions.length} record(s)</span>
        </div>
        {!session ? (
          <div className="dash-empty">Sign in to view your NS form autofill history.</div>
        ) : (
          <DashboardPages
            items={submissions}
            label="NS submissions"
            empty="No NS form autofill submissions yet."
            renderItem={(sub) => (
              <article className="dash-card" key={sub.id}>
                <header className="dash-row dash-between">
                  <h3>{String(sub.filledData.workRelatedTo ?? sub.template?.title ?? 'NS Request')}</h3>
                  <span
                    className={`dash-chip ${sub.status === 'SUBMITTED'
                      ? 'dash-chip-good'
                      : sub.status === 'FAILED'
                        ? 'dash-error'
                        : 'dash-chip-warn'
                      }`}
                  >
                    {sub.status}
                  </span>
                </header>
                <p className="dash-meta">
                  {String(sub.filledData.faculty ?? '')} · {String(sub.filledData.fromDate ?? '')}{' '}
                  ({String(sub.filledData.fromTime ?? '')}–{String(sub.filledData.toTime ?? '')})
                </p>
              </article>
            )}
          />
        )}
      </div>
    </DashboardPage>
  );
}
