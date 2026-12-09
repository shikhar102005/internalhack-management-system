import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, Sparkles, Wrench } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  uploadHostelMaintenancePhoto,
  type HostelRequestRecord,
} from '../lib/api.ts';
import {
  HostelRoomSetupCard,
  hasSavedHostelLocation,
  useSyncedHostelSession,
} from '../components/HostelRoomSetupCard.tsx';
import { MaintenancePhotoPicker } from '../components/MaintenancePhotoPicker.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';

type MaintenanceCategory = 'ELECTRICAL' | 'PLUMBING' | 'CARPENTRY' | 'INTERNET' | 'OTHER';

export function HostelPage() {
  const [hostelRequests, setHostelRequests] = useState<HostelRequestRecord[]>([]);
  const [maintCategory, setMaintCategory] = useState<MaintenanceCategory>('ELECTRICAL');
  const [maintDescription, setMaintDescription] = useState('');
  const [maintPhoto, setMaintPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(getStoredSession()));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [session, setSession] = useSyncedHostelSession();
  const hasHostelLocation = hasSavedHostelLocation(session);

  async function loadHostelRequests() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<{ requests: HostelRequestRecord[] }>('/api/v1/hostel/requests');
      setHostelRequests(res.requests);
    } catch {
      // Non-critical if user has no active requests or backend offline
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHostelRequests();
  }, []);

  async function handleCleaningRequest() {
    if (!session || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const res = await apiRequest<{ request: HostelRequestRecord; deliveryStatus: string }>(
        '/api/v1/hostel/cleaning',
        { method: 'POST', body: JSON.stringify({}) }
      );
      setNotice(
        `Cleaning requested for room ${res.request.roomNumber} (WhatsApp queue: ${res.deliveryStatus}).`
      );
      await loadHostelRequests();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit cleaning request');
    } finally {
      setBusy(false);
    }
  }

  async function handleMaintenanceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session || busy || !maintDescription.trim()) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const photoPath = maintPhoto
        ? await uploadHostelMaintenancePhoto(maintPhoto)
        : undefined;
      const res = await apiRequest<{ request: HostelRequestRecord; deliveryStatus: string }>(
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
      setNotice(
        `Maintenance ticket queued for room ${res.request.roomNumber} (${res.deliveryStatus}).`
      );
      await loadHostelRequests();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit maintenance request');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-white">Hostel Cleaning &amp; Maintenance</h1>
          <p className="mt-1 text-sm text-[#d4d4dc]">
            Dispatch room cleaning and maintenance tickets directly to your hostel block desk.
          </p>
        </div>
        {!session && (
          <Link
            to="/dashboard/notifications"
            className="vitsy-btn inline-flex h-9 items-center rounded bg-[#2b6be0] px-4 text-xs font-bold text-white hover:bg-[#235ac2]"
          >
            Sign in to Dispatch
          </Link>
        )}
      </div>

      {error && (
        <div role="alert" className="vitsy-slide-down rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="vitsy-slide-down rounded border border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      <HostelRoomSetupCard
        session={session}
        onSaved={(next) => {
          setSession(next);
          setNotice(
            `Saved ${next.user.hostelBlock} · Room ${next.user.roomNumber}. It will be reused for all future requests.`
          );
        }}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <section
          className="vitsy-card vitsy-stagger flex flex-col justify-between gap-4 rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs"
          style={{ '--stagger': 0 } as React.CSSProperties}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
                <h2 className="font-anton text-base tracking-wide text-white">
                  Room Cleaning Dispatch
                </h2>
              </div>
              <StatusBadge
                label={
                  hasHostelLocation
                    ? `${session?.user.hostelBlock} · Room ${session?.user.roomNumber}`
                    : session
                      ? 'Setup Required'
                      : 'Sign in Required'
                }
                tone={hasHostelLocation ? 'good' : 'warn'}
              />
            </div>
            <p className="text-sm text-[#d4d4dc]">
              Queues an instant cleaning notice for your saved hostel block and room to the block
              WhatsApp housekeeping desk.
            </p>
          </div>
          <button
            type="button"
            disabled={!session || !hasHostelLocation || busy}
            onClick={() => void handleCleaningRequest()}
            className="vitsy-btn inline-flex h-9 w-fit cursor-pointer items-center gap-2 rounded bg-[#55d89a] px-4 text-xs font-bold text-black hover:bg-[#67f5ae] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <BedDouble className="h-4 w-4" aria-hidden="true" />
            <span>
              {!session
                ? 'Sign in to Request'
                : !hasHostelLocation
                  ? 'Save Block & Room Above'
                  : 'Request Room Cleaning'}
            </span>
          </button>
        </section>

        <form
          onSubmit={(e) => void handleMaintenanceSubmit(e)}
          className="vitsy-card vitsy-stagger space-y-4 rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs"
          style={{ '--stagger': 1 } as React.CSSProperties}
        >
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-base tracking-wide text-white">
              Report Room Maintenance
            </h2>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-[150px_1fr]">
            <select
              aria-label="Maintenance category"
              value={maintCategory}
              onChange={(e) => setMaintCategory(e.target.value as MaintenanceCategory)}
              className="h-9 rounded border border-[#3f3f4d] bg-black px-2.5 text-xs text-white"
            >
              <option value="ELECTRICAL">Electrical</option>
              <option value="PLUMBING">Plumbing</option>
              <option value="CARPENTRY">Carpentry</option>
              <option value="INTERNET">Internet</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              type="text"
              maxLength={140}
              value={maintDescription}
              onChange={(e) => setMaintDescription(e.target.value)}
              placeholder="Brief issue description (max 140 chars)"
              aria-label="Maintenance issue description"
              className="h-9 rounded border border-[#3f3f4d] bg-black px-3 text-xs text-white placeholder:text-[#7c7c8e]"
            />
          </div>
          <MaintenancePhotoPicker photo={maintPhoto} onChange={setMaintPhoto} />
          <button
            type="submit"
            disabled={!session || !hasHostelLocation || busy || !maintDescription.trim()}
            className="vitsy-btn inline-flex h-9 cursor-pointer items-center rounded bg-white px-4 text-xs font-bold text-black hover:bg-[#e8e8ee] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {!session
              ? 'Sign in to Submit'
              : !hasHostelLocation
                ? 'Save Block & Room Above'
                : 'Submit Maintenance Ticket'}
          </button>
        </form>
      </div>

      <section
        className="vitsy-stagger rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs"
        style={{ '--stagger': 2 } as React.CSSProperties}
      >
        <div className="mb-3 flex items-center justify-between border-b border-[#272730] pb-2.5">
          <h2 className="font-anton text-base tracking-wide text-white">Recent Hostel Requests</h2>
          <span className="font-mono-tabular text-[11px] text-[#9e9eae]">
            {hostelRequests.length} ticket(s)
          </span>
        </div>

        {!session ? (
          <p className="text-[#9e9eae]">Sign in to view your hostel cleaning and maintenance tickets.</p>
        ) : loading ? (
          <div className="space-y-2">
            <div className="vitsy-skeleton h-10 rounded" />
            <div className="vitsy-skeleton h-10 rounded" />
          </div>
        ) : hostelRequests.length === 0 ? (
          <p className="text-[#9e9eae]">No hostel requests submitted yet.</p>
        ) : (
          <div className="space-y-2.5">
            {hostelRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#272730] bg-black p-3"
              >
                <div>
                  <span className="font-semibold text-white">
                    {req.type === 'CLEANING' ? 'Cleaning' : `Maintenance (${req.category ?? 'OTHER'})`}
                  </span>
                  <span className="ml-2 font-mono-tabular text-[#4ca1fe]">
                    Room {req.roomNumber}
                  </span>
                  {req.description && <p className="mt-1 text-[#d4d4dc]">{req.description}</p>}
                </div>
                <StatusBadge
                  label={req.deliveryStatus}
                  tone={
                    req.deliveryStatus === 'SENT'
                      ? 'good'
                      : req.deliveryStatus === 'FAILED'
                        ? 'danger'
                        : 'warn'
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
