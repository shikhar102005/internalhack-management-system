import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, RefreshCw, Sparkles, Wrench } from 'lucide-react';
import {
  notifyHostelRequestError,
  notifyHostelDeliveryUpdate,
} from '../components/HostelDeliveryNotifier.tsx';
import {
  apiRequest,
  isHostelDeliveryPending,
  uploadHostelMaintenancePhoto,
  type HostelRequestRecord,
  type StoredSession,
} from '../lib/api.ts';
import {
  HostelRoomSetupCard,
  hasSavedHostelLocation,
  hasSavedHostelRoom,
  useSyncedHostelSession,
} from '../components/HostelRoomSetupCard.tsx';
import { HostelWhatsAppVerification } from '../components/HostelWhatsAppVerification.tsx';
import { HostelWhatsAppGroups } from '../components/HostelWhatsAppGroups.tsx';
import { HostelWhatsAppDevice } from '../components/HostelWhatsAppDevice.tsx';
import { MaintenancePhotoPicker } from '../components/MaintenancePhotoPicker.tsx';
import { DashboardPage, DashboardPages, dashboardError } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';

type MaintenanceCategory = 'ELECTRICAL' | 'PLUMBING' | 'CARPENTRY' | 'INTERNET' | 'OTHER';
const statusRefreshDelays = [5_000, 10_000, 20_000];

export function HostelPage() {
  const [session, setSession] = useSyncedHostelSession();
  return <HostelWorkspace key={session?.user.id ?? 'guest'} session={session} onSessionSaved={setSession} />;
}

function HostelWorkspace({ session, onSessionSaved }: {
  session: StoredSession | null;
  onSessionSaved: (session: StoredSession) => void;
}) {
  const [hostelRequests, setHostelRequests] = useState<HostelRequestRecord[]>([]);
  const [maintCategory, setMaintCategory] = useState<MaintenanceCategory>('ELECTRICAL');
  const [maintDescription, setMaintDescription] = useState('');
  const [maintPhoto, setMaintPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [submissionNotice, setSubmissionNotice] = useState('');
  const [loading, setLoading] = useState(Boolean(session));
  const log = usePageLog();
  const hasHostelLocation = hasSavedHostelLocation(session);
  const hasHostelRoom = hasSavedHostelRoom(session);

  const [refresh, setRefresh] = useState(0);
  const [historyError, setHistoryError] = useState(false);
  const [senderUnavailable, setSenderUnavailable] = useState(false);
  const records = useRef<HostelRequestRecord[]>([]);
  const cleaningId = useRef<{ id: string; location: string } | undefined>(undefined);
  const maintenanceAttempt = useRef<{ id: string; body: string; photo: File | null; location: string; path?: string } | undefined>(undefined);
  const writeInProgress = useRef(false);
  const userId = session?.user.id;

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    function loadHistory(attempt = 0) {
      if (controller.signal.aborted) return;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      void apiRequest<{ requests: HostelRequestRecord[]; senderAvailable?: boolean }>('/api/v1/hostel/requests', { signal })
        .then(({ requests, senderAvailable }) => {
          if (controller.signal.aborted) return;
          const previous = new Map(records.current.map((request) => [request.id, request.deliveryStatus]));
          for (const request of requests) {
            const status = previous.get(request.id);
            if (status && isHostelDeliveryPending(status) && !isHostelDeliveryPending(request.deliveryStatus)) {
              notifyHostelDeliveryUpdate(request);
            }
          }
          records.current = requests;
          setHostelRequests(requests);
          setSenderUnavailable(senderAvailable === false);
          setHistoryError(false);
          const delay = statusRefreshDelays[attempt];
          if (delay !== undefined && requests.some(request => isHostelDeliveryPending(request.deliveryStatus))) {
            timer = setTimeout(() => {
              if (!document.hidden) loadHistory(attempt + 1);
            }, delay);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setHistoryError(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }
    queueMicrotask(loadHistory);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [userId, refresh]);

  function recordRequest(request: HostelRequestRecord, deliveryStatus: string) {
    const next = { ...request, deliveryStatus: request.deliveryStatus ?? deliveryStatus };
    records.current = [next, ...records.current.filter((item) => item.id !== request.id)].slice(0, 20);
    setHostelRequests(records.current);
    if (isHostelDeliveryPending(next.deliveryStatus)) setRefresh(value => value + 1);
  }

  async function handleCleaningRequest() {
    if (!session || writeInProgress.current || !hasHostelLocation) return;
    writeInProgress.current = true;
    const location = `${session.user.hostelBlock?.trim()}\u0000${session.user.roomNumber?.trim()}`;
    if (cleaningId.current?.location !== location) cleaningId.current = { id: crypto.randomUUID(), location };
    const attempt = cleaningId.current;
    setBusy(true);
    setSubmissionNotice('');
    try {
      const res = await apiRequest<{
        deliveryStatus: string;
        awaitingMembership?: boolean;
        request?: HostelRequestRecord;
      }>(
        '/api/v1/hostel/cleaning',
        { method: 'POST', body: JSON.stringify({ requestId: attempt.id }) }
      );
      const roomLabel = res.request?.roomNumber ?? res.request?.room ?? session.user.roomNumber ?? '';
      cleaningId.current = undefined;
      if (res.request) recordRequest(res.request, res.deliveryStatus);
      if (res.awaitingMembership) setSubmissionNotice('Cleaning request saved. WhatsApp verification will resume when the sender reconnects.');
      log({ text: `Cleaning requested for room ${roomLabel} (WhatsApp queue: ${res.deliveryStatus}).` });
    } catch (err: unknown) {
      const message = dashboardError(err, 'Unable to submit cleaning request.');
      log({ text: message, error: true });
      notifyHostelRequestError(message);
    } finally {
      writeInProgress.current = false;
      setBusy(false);
    }
  }

  async function handleMaintenanceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session || writeInProgress.current || !hasHostelLocation || !maintDescription.trim()) return;
    writeInProgress.current = true;
    const body = { category: maintCategory, description: maintDescription.trim() };
    const fingerprint = JSON.stringify(body);
    const location = `${session.user.hostelBlock?.trim()}\u0000${session.user.roomNumber?.trim()}`;
    if (maintenanceAttempt.current?.body !== fingerprint || maintenanceAttempt.current?.photo !== maintPhoto ||
        maintenanceAttempt.current?.location !== location) {
      maintenanceAttempt.current = { id: crypto.randomUUID(), body: fingerprint, photo: maintPhoto, location };
    }
    const attempt = maintenanceAttempt.current;
    setBusy(true);
    setSubmissionNotice('');
    try {
      if (maintPhoto && !attempt.path) attempt.path = await uploadHostelMaintenancePhoto(maintPhoto);
      const res = await apiRequest<{
        deliveryStatus: string;
        awaitingMembership?: boolean;
        request?: HostelRequestRecord;
      }>(
        '/api/v1/hostel/maintenance',
        {
          method: 'POST',
          body: JSON.stringify({
            ...body,
            requestId: attempt.id,
            ...(attempt.path ? { photoPath: attempt.path } : {}),
          }),
        }
      );
      setMaintDescription('');
      setMaintPhoto(null);
      const roomLabel = res.request?.roomNumber ?? res.request?.room ?? session.user.roomNumber ?? '';
      maintenanceAttempt.current = undefined;
      if (res.request) recordRequest(res.request, res.deliveryStatus);
      if (res.awaitingMembership) setSubmissionNotice('Maintenance ticket saved. WhatsApp verification will resume when the sender reconnects.');
      log({ text: `Maintenance ticket queued for room ${roomLabel} (${res.deliveryStatus}).` });
    } catch (err: unknown) {
      const message = dashboardError(err, 'Unable to submit maintenance request.');
      log({ text: message, error: true });
      notifyHostelRequestError(message);
    } finally {
      writeInProgress.current = false;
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
          onSessionSaved(next);
          log({ text: 'Saved hostel room details for future requests.' });
        }}
      />

      {hasHostelRoom && session && <HostelWhatsAppVerification session={session} />}
      {session?.user.role === 'ADMIN' && <HostelWhatsAppGroups />}
      {session && !hasHostelRoom && <HostelWhatsAppDevice />}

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
                    ? hasHostelRoom ? 'WhatsApp Number Required' : 'Setup Required'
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
                      ? hasHostelRoom ? 'Save WhatsApp Number' : 'Save Block & Room Above'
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
                    ? hasHostelRoom ? 'Save WhatsApp Number' : 'Save Block & Room Above'
                    : 'Submit Maintenance Ticket'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="dash-panel">
        <div className="dash-row dash-between">
          <h2>Recent Hostel Requests</h2>
          {session && (
            <button type="button" className="dash-button" disabled={loading || busy} onClick={() => {
              setHistoryError(false);
              setLoading(true);
              setRefresh((value) => value + 1);
            }}>
              <RefreshCw aria-hidden="true" />
              Refresh status
            </button>
          )}
        </div>

        {historyError && session && <p className="dash-feedback dash-error" role="alert">Unable to load requests. Use Refresh status to try again.</p>}
        {senderUnavailable && hostelRequests.some(request => isHostelDeliveryPending(request.deliveryStatus)) && (
          <p role="status" className="dash-feedback">The WhatsApp sender is offline. Saved requests will resume when it reconnects.</p>
        )}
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
                    aria-live="polite"
                    className={`dash-chip ${
                      req.deliveryStatus === 'SENT'
                        ? 'dash-chip-good'
                        : req.deliveryStatus === 'FAILED'
                          ? 'dash-error'
                          : 'dash-chip-warn'
                    }`}
                  >
                    {req.deliveryStatus === 'SENT' ? 'Delivered'
                      : req.deliveryStatus === 'PENDING' ? 'Queued for WhatsApp'
                      : req.deliveryStatus === 'AWAITING_CONFIRMATION' ? 'Awaiting WhatsApp receipt'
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
