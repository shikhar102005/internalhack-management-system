import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, Sparkles, Wrench } from 'lucide-react';
import {
  notifyHostelRequestError,
  notifyHostelRequestQueued,
} from '../components/HostelDeliveryNotifier.tsx';
import {
  apiRequest,
  getStoredSession,
  isHostelDeliveryPending,
  uploadHostelMaintenancePhoto,
  type HostelRequestRecord,
} from '../lib/api.ts';
import {
  HostelRoomSetupCard,
  hasSavedHostelLocation,
  useSyncedHostelSession,
} from '../components/HostelRoomSetupCard.tsx';
import { MaintenancePhotoPicker } from '../components/MaintenancePhotoPicker.tsx';
import { DashboardPage, DashboardPages, dashboardError } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';

type MaintenanceCategory = 'ELECTRICAL' | 'PLUMBING' | 'CARPENTRY' | 'INTERNET' | 'OTHER';

export function HostelPage() {
  const [hostelRequests, setHostelRequests] = useState<HostelRequestRecord[]>([]);
  const [maintCategory, setMaintCategory] = useState<MaintenanceCategory>('ELECTRICAL');
  const [maintDescription, setMaintDescription] = useState('');
  const [maintPhoto, setMaintPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [submissionNotice, setSubmissionNotice] = useState('');
  const [loading, setLoading] = useState(Boolean(getStoredSession()));
  const log = usePageLog();
  const [session, setSession] = useSyncedHostelSession();
  const hasHostelLocation = hasSavedHostelLocation(session);

  async function loadHostelRequests() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<{ requests: HostelRequestRecord[] }>('/api/v1/hostel/requests');
      setHostelRequests(Array.isArray(res.requests) ? res.requests : []);
    } catch {
      log({ text: 'Could not load hostel requests.', error: true, key: 'hostel-requests' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    if (!getStoredSession()) return;
    void apiRequest<{ requests?: HostelRequestRecord[] }>('/api/v1/hostel/requests')
      .then((res) => {
        if (active) setHostelRequests(Array.isArray(res.requests) ? res.requests : []);
      })
      .catch(() => {
        if (active) log({ text: 'Could not load hostel requests.', error: true, key: 'hostel-requests' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [log]);

  useEffect(() => {
    if (!session || !hostelRequests.some((r) => isHostelDeliveryPending(r.deliveryStatus))) return;
    const timer = setTimeout(() => {
      void loadHostelRequests();
    }, 1500);
    return () => clearTimeout(timer);
  }, [hostelRequests, session]);

  async function handleCleaningRequest() {
    if (!session || busy) return;
    setBusy(true);
    setSubmissionNotice('');
    try {
      const res = await apiRequest<{
        deliveryStatus: string;
        awaitingMembership?: boolean;
        request?: HostelRequestRecord;
      }>(
        '/api/v1/hostel/cleaning',
        { method: 'POST', body: JSON.stringify({}) }
      );
      const roomLabel = res.request?.roomNumber ?? res.request?.room ?? session.user.roomNumber ?? '';
      if (res.request) notifyHostelRequestQueued(res.request);
      if (res.awaitingMembership) setSubmissionNotice('Cleaning request saved. WhatsApp verification will resume when the sender reconnects.');
      log({ text: `Cleaning requested for room ${roomLabel} (WhatsApp queue: ${res.deliveryStatus}).` });
      await loadHostelRequests();
    } catch (err: unknown) {
      const message = dashboardError(err, 'Unable to submit cleaning request.');
      log({ text: message, error: true });
      notifyHostelRequestError(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMaintenanceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session || busy || !maintDescription.trim()) return;
    setBusy(true);
    setSubmissionNotice('');
    try {
      const photoPath = maintPhoto
        ? await uploadHostelMaintenancePhoto(maintPhoto)
        : undefined;
      const res = await apiRequest<{
        deliveryStatus: string;
        awaitingMembership?: boolean;
        request?: HostelRequestRecord;
      }>(
        '/api/v1/hostel/maintenance',
        {
          method: 'POST',
          body: JSON.stringify({
            category: maintCategory,
            description: maintDescription.trim(),
            ...(photoPath ? { photoPath } : {}),
          }),
        }
      );
      setMaintDescription('');
      setMaintPhoto(null);
      const roomLabel = res.request?.roomNumber ?? res.request?.room ?? session.user.roomNumber ?? '';
      if (res.request) notifyHostelRequestQueued(res.request);
      if (res.awaitingMembership) setSubmissionNotice('Maintenance ticket saved. WhatsApp verification will resume when the sender reconnects.');
      log({ text: `Maintenance ticket queued for room ${roomLabel} (${res.deliveryStatus}).` });
      await loadHostelRequests();
    } catch (err: unknown) {
      const message = dashboardError(err, 'Unable to submit maintenance request.');
      log({ text: message, error: true });
      notifyHostelRequestError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardPage
      title="Hostel Cleaning & Maintenance"
      icon={BedDouble}
      color="green"
      action={
        !session ? (
          <Link to="/login" className="dash-button dash-primary">
            Sign in to dispatch
          </Link>
        ) : undefined
      }
    >
      <HostelRoomSetupCard
        session={session}
        onSaved={(next) => {
          setSession(next);
          log({ text: 'Saved hostel room details for future requests.' });
        }}
      />

      {submissionNotice && <p role="status" className="dash-card dash-meta">{submissionNotice}</p>}
      <div className="dash-panel">
        <div className="dash-cards">
          <section className="dash-card">
            <header className="dash-row dash-between">
              <div className="dash-row">
                <Sparkles aria-hidden="true" />
                <h2>Room Cleaning Dispatch</h2>
              </div>
              <span className={`dash-chip ${hasHostelLocation ? 'dash-chip-good' : 'dash-chip-warn'}`}>
                {hasHostelLocation
                  ? `${session?.user.hostelBlock} · Room ${session?.user.roomNumber}`
                  : session
                    ? 'Setup Required'
                    : 'Sign in Required'}
              </span>
            </header>
            <p className="dash-meta">
              Queues an instant cleaning notice for your saved hostel block and room to the block
              WhatsApp housekeeping desk.
            </p>
            <div className="dash-form-actions">
              <button
                type="button"
                disabled={!session || !hasHostelLocation || busy}
                onClick={() => void handleCleaningRequest()}
                className="dash-button dash-primary"
              >
                <BedDouble aria-hidden="true" />
                <span>
                  {!session
                    ? 'Sign in to Request'
                    : !hasHostelLocation
                      ? 'Save Block & Room Above'
                      : 'Request Room Cleaning'}
                </span>
              </button>
            </div>
          </section>

          <form onSubmit={(e) => void handleMaintenanceSubmit(e)} className="dash-card dash-form">
            <header className="dash-row">
              <Wrench aria-hidden="true" />
              <h2>Report Room Maintenance</h2>
            </header>
            <div className="dash-form-fields">
              <label>
                <span>Category</span>
                <select
                  aria-label="Maintenance category"
                  value={maintCategory}
                  onChange={(e) => setMaintCategory(e.target.value as MaintenanceCategory)}
                >
                  <option value="ELECTRICAL">Electrical</option>
                  <option value="PLUMBING">Plumbing</option>
                  <option value="CARPENTRY">Carpentry</option>
                  <option value="INTERNET">Internet</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label>
                <span>Issue description</span>
                <input
                  type="text"
                  maxLength={140}
                  value={maintDescription}
                  onChange={(e) => setMaintDescription(e.target.value)}
                  placeholder="Brief issue description (max 140 chars)"
                  aria-label="Maintenance issue description"
                />
              </label>
            </div>
            <MaintenancePhotoPicker photo={maintPhoto} onChange={setMaintPhoto} />
            <div className="dash-form-actions">
              <button
                type="submit"
                disabled={!session || !hasHostelLocation || busy || !maintDescription.trim()}
                className="dash-button dash-primary"
              >
                {!session
                  ? 'Sign in to Submit'
                  : !hasHostelLocation
                    ? 'Save Block & Room Above'
                    : 'Submit Maintenance Ticket'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="dash-panel">
        <div className="dash-row dash-between">
          <h2>Recent Hostel Requests</h2>
          <span className="dash-chip">{hostelRequests.length} ticket(s)</span>
        </div>

        {!session ? (
          <div className="dash-empty">
            Sign in to view your hostel cleaning and maintenance tickets.
          </div>
        ) : loading ? (
          <div className="dash-empty">Loading hostel requests…</div>
        ) : (
          <DashboardPages
            items={hostelRequests}
            label="Hostel requests"
            empty="No hostel requests submitted yet."
            renderItem={(req) => (
              <article className="dash-card" key={req.id}>
                <header className="dash-row dash-between">
                  <h3>
                    {req.type === 'CLEANING' ? 'Cleaning' : `Maintenance (${req.category ?? 'OTHER'})`}
                  </h3>
                  <span
                    className={`dash-chip ${
                      req.deliveryStatus === 'SENT'
                        ? 'dash-chip-good'
                        : req.deliveryStatus === 'FAILED'
                          ? 'dash-error'
                          : 'dash-chip-warn'
                    }`}
                  >
                    {req.deliveryStatus === 'SENT' ? 'Delivered'
                      : req.deliveryStatus === 'AWAITING_CONFIRMATION' ? 'Awaiting WhatsApp'
                      : req.deliveryStatus === 'UNCONFIRMED' ? 'Unconfirmed'
                      : req.deliveryStatus}
                  </span>
                </header>
                <p className="dash-meta">Room {req.roomNumber ?? req.room}</p>
                {req.description && <p>{req.description}</p>}
              </article>
            )}
          />
        )}
      </div>
    </DashboardPage>
  );
}
