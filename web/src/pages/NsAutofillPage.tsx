import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, FileSearch, Play, ShieldAlert, Upload } from 'lucide-react';
import {
  defaultNsVenueType, findNsAcademicBlock, findNsWorkCategory, nsAcademicBlocks, nsVenueTypes, nsWorkCategories,
  type NsAcademicBlock, type NsVenueType, type NsWorkCategory,
} from '../../../shared/ns-options.ts';
import { apiRequest, getStoredSession, type StoredSession, type VtopStatusResponse } from '../lib/api.ts';
import { DashboardPage, DashboardPages, dashboardError } from '../components/DashboardPage.tsx';

interface ScannedPreview {
  school?: string;
  faculty: string;
  venueType: NsVenueType;
  academicBlock?: NsAcademicBlock;
  venue: string;
  workRelatedTo: string;
  workCategory?: NsWorkCategory;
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
  status: 'SENT' | 'SUBMITTED' | 'DRAFT' | 'FAILED' | 'UNCONFIRMED' | 'IN_PROGRESS';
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

function fetchNsContext() {
  return Promise.all([
    apiRequest<VtopStatusResponse>('/api/v1/integration/vtop/status').catch(() => null),
    apiRequest<{ submissions: SubmissionRecord[] }>('/api/v1/integration/forms/submissions').catch(() => null),
  ]);
}

export function NsAutofillPage() {
  const [session, setSession] = useState(getStoredSession);
  useEffect(() => {
    const update = () => setSession(getStoredSession());
    window.addEventListener('vit-auth-changed', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('vit-auth-changed', update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return <NsAutofillWorkspace key={session?.user.id ?? 'guest'} session={session} />;
}

function NsAutofillWorkspace({ session }: { session: StoredSession | null }) {

  const [vtopConnected, setVtopConnected] = useState<boolean | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [filling, setFilling] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [confidence, setConfidence] = useState<'HIGH' | 'MEDIUM' | 'LOW' | null>(null);
  const [rawText, setRawText] = useState('');

  const [school, setSchool] = useState('');
  const [faculty, setFaculty] = useState('');
  const [venueType, setVenueType] = useState<NsVenueType>(defaultNsVenueType);
  const [selectedBlock, setSelectedBlock] = useState<NsAcademicBlock | ''>('');
  const [venue, setVenue] = useState('');
  const [workRelatedTo, setWorkRelatedTo] = useState<NsWorkCategory | ''>('');
  const [briefDetail, setBriefDetail] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const submissionAttempt = useRef<{ payload: string; id: string } | null>(null);
  const busySubmitting = useRef(false);
  const [portalMessage, setPortalMessage] = useState('');
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);

  const hasSession = Boolean(session);
  const academicBlock = selectedBlock || findNsAcademicBlock(venue) || '';
  const needsRoom = venueType === 'ACADEMIC' || venueType === 'LAB';
  const validRange = Boolean(fromDate && toDate && fromTime && toTime && `${toDate}T${toTime}` > `${fromDate}T${fromTime}`);
  const canSubmit = hasSession && vtopConnected === true && !scanning && !filling && !submitted &&
    validRange && (!needsRoom || Boolean(venue.trim())) && [faculty, workRelatedTo, briefDetail].every((value) => value.trim());

  const applyContext = useCallback(([status, history]: Awaited<ReturnType<typeof fetchNsContext>>) => {
    if (status) setVtopConnected(status.portal === 'VTOP' && (status.hasActiveSession ?? status.connected));
    if (history) setSubmissions(history.submissions.filter((record) => record.template?.code === 'NS_LATE_HOUR'));
  }, []);

  useEffect(() => {
    if (!hasSession) return;
    let active = true;
    void fetchNsContext().then((context) => {
      if (active) applyContext(context);
    });
    return () => { active = false; };
  }, [applyContext, hasSession]);

  async function handleImagePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!session || !file || scanning || filling) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
      setError('Choose a PNG, JPG, or WebP image up to 8 MB.');
      return;
    }
    setScanning(true);
    setError('');
    setNotice('');
    setPortalMessage('');
    setConfidence(null);
    setRawText('');
    setSubmitted(false);
    submissionAttempt.current = null;
    try {
      const imageDataUrl = await readFileAsDataUrl(file);
      setImageDataUrl(imageDataUrl);
      const { preview: p } = await apiRequest<{ preview: ScannedPreview }>('/api/v1/integration/ns/scan', {
        method: 'POST',
        body: JSON.stringify({ imageDataUrl }),
      });
      setSchool(p.school ?? '');
      setFaculty(p.faculty);
      setVenueType(p.venueType);
      setSelectedBlock(p.academicBlock && p.academicBlock !== findNsAcademicBlock(p.venue) ? p.academicBlock : '');
      setVenue(p.venue);
      setWorkRelatedTo(p.workCategory ?? findNsWorkCategory(p.workRelatedTo) ?? '');
      setBriefDetail(p.briefDetail);
      setFromDate(p.fromDate);
      setToDate(p.toDate);
      setFromTime(p.fromTime);
      setToTime(p.toTime);
      setRawText(p.rawText);
      setConfidence(p.confidence);
      setNotice(p.rawText ? 'Review the extracted details and complete any blank fields before applying.' :
        'No text was detected. Try a clearer screenshot or enter the details below.');
    } catch (err: unknown) {
      setError(dashboardError(err, 'Failed to scan the notice.'));
      setSchool(''); setFaculty(''); setVenueType(defaultNsVenueType); setSelectedBlock(''); setVenue('');
      setWorkRelatedTo(''); setBriefDetail(''); setFromDate(''); setToDate(''); setFromTime(''); setToTime('');
    } finally {
      setScanning(false);
    }
  }

  async function handlePlaywrightFill(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit || busySubmitting.current) return;
    busySubmitting.current = true;
    setFilling(true);
    setError('');
    setNotice('');
    setPortalMessage('');
    const payload = {
      ...(school.trim() ? { school: school.trim() } : {}),
      faculty: faculty.trim(), venueType, academicBlock: academicBlock || undefined,
      venue: venue.trim() || undefined, workRelatedTo,
      briefDetail: briefDetail.trim(), fromDate, toDate, fromTime, toTime, submit: true,
    };
    const serialized = JSON.stringify(payload);
    if (submissionAttempt.current?.payload !== serialized) {
      submissionAttempt.current = { payload: serialized, id: crypto.randomUUID() };
    }
    try {
      const res = await apiRequest<NsFillResponse>('/api/v1/integration/ns/fill', {
        method: 'POST',
        body: JSON.stringify({ ...payload, requestId: submissionAttempt.current.id }),
      });
      setPortalMessage(res.portalMessage ?? '');
      if (res.status === 'SENT' || res.status === 'SUBMITTED') {
        setSubmitted(true);
        setNotice('Late-hour application sent to VTOP.');
      } else if (res.status === 'UNCONFIRMED' || res.status === 'IN_PROGRESS') {
        setSubmitted(true);
        setError(res.message);
      } else {
        setError(res.message);
        if (res.sessionExpired) setVtopConnected(false);
        if (res.status === 'FAILED') submissionAttempt.current = null;
      }
      applyContext(await fetchNsContext());
    } catch (err: unknown) {
      setError(dashboardError(err, 'Could not complete the VTOP application request.'));
    } finally {
      busySubmitting.current = false;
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
        <div role="status" className="dash-feedback dash-row">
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
                <h2>Upload notice screenshot</h2>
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
              Choose a notice image to extract its text and fill the application preview.
            </p>
            <label>
              <span>Notice image (PNG, JPG, WebP)</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={!session || scanning || filling}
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
            {scanning && <p className="dash-row" role="status"><FileSearch aria-hidden="true" /> Reading the notice…</p>}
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
                <h2>Review late-hour application</h2>
              </div>
              <span className={`dash-chip ${vtopConnected ? 'dash-chip-good' : 'dash-chip-warn'}`}>
                {vtopConnected ? 'VTOP Session Ready' : vtopConnected === false ? 'Connect VTOP to apply' : 'Checking VTOP connection'}
              </span>
            </header>

            <div className="dash-form-fields">
              <label>
                <span>School</span>
                <input value={school} onChange={(e) => setSchool(e.target.value)} placeholder="e.g. SCOPE" maxLength={80} />
              </label>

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
                  onChange={(e) => setVenueType(e.target.value as NsVenueType)}
                >
                  {Object.entries(nsVenueTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                </select>
              </label>

              <label>
                <span>Academic Block</span>
                <select value={academicBlock} onChange={(e) => setSelectedBlock(e.target.value as NsAcademicBlock | '')}>
                  <option value="">Select academic block</option>
                  {nsAcademicBlocks.map((block) => <option key={block}>{block}</option>)}
                </select>
              </label>

              <label>
                <span>Venue / Room</span>
                <input
                  type="text"
                  required={needsRoom}
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="SJT-404"
                />
              </label>

              <label>
                <span>Work Related To</span>
                <select
                  required
                  value={workRelatedTo}
                  onChange={(e) => setWorkRelatedTo(e.target.value as NsWorkCategory | '')}
                >
                  <option value="">Select work category</option>
                  {nsWorkCategories.map((category) => <option key={category}>{category}</option>)}
                </select>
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

            {fromDate && toDate && fromTime && toTime && !validRange &&
              <p className="dash-feedback dash-error">The end date and time must be after the start.</p>}

            <div className="dash-form-actions">
              <button
                type="submit"
                disabled={!canSubmit}
                className="dash-button dash-primary"
              >
                <Play aria-hidden="true" />
                <span>{filling ? 'Applying on VTOP…' : 'Apply on VTOP'}</span>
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
                    className={`dash-chip ${sub.status === 'SENT' || sub.status === 'SUBMITTED'
                      ? 'dash-chip-good'
                      : sub.status === 'FAILED'
                        ? 'dash-error'
                        : 'dash-chip-warn'
                      }`}
                  >
                    {sub.status === 'SENT' ? 'Sent to VTOP' : sub.status}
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
