import { useEffect, useState } from 'react';
import { Building2, Sparkles, WashingMachine, Wrench } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  uploadHostelMaintenancePhoto,
  type CampusFacilityRecord,
  type HostelRequestRecord,
  type LaundryFacilityRecord,
} from '../lib/api.ts';
import {
  HostelRoomSetupCard,
  hasSavedHostelLocation,
  useSyncedHostelSession,
} from '../components/HostelRoomSetupCard.tsx';
import { MaintenancePhotoPicker } from '../components/MaintenancePhotoPicker.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';

type MaintenanceCategory = 'ELECTRICAL' | 'PLUMBING' | 'CARPENTRY' | 'INTERNET' | 'OTHER';

export function ServicesPage() {
  const [laundry, setLaundry] = useState<LaundryFacilityRecord[]>([]);
  const [directory, setDirectory] = useState<CampusFacilityRecord[]>([]);
  const [hostelRequests, setHostelRequests] = useState<HostelRequestRecord[]>([]);
  const [category, setCategory] = useState('');
  const [maintCategory, setMaintCategory] = useState<MaintenanceCategory>('ELECTRICAL');
  const [maintDescription, setMaintDescription] = useState('');
  const [maintPhoto, setMaintPhoto] = useState<File | null>(null);
  const [hostelBusy, setHostelBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [session, setSession] = useSyncedHostelSession();
  const hasHostelLocation = hasSavedHostelLocation(session);

  async function loadServices(cat = '') {
    setError('');
    try {
      const qs = cat ? `?category=${encodeURIComponent(cat)}` : '';
      const [l, d] = await Promise.all([
        apiRequest<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry'),
        apiRequest<{ facilities: CampusFacilityRecord[] }>(`/api/v1/services/directory${qs}`),
      ]);
      setLaundry(l.facilities);
      setDirectory(d.facilities);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load campus services');
    }
  }

  async function loadHostelRequests() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<{ requests: HostelRequestRecord[] }>('/api/v1/hostel/requests');
      setHostelRequests(res.requests);
    } catch {
      // Non-critical if user has no active hostel requests or backend offline
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry'),
      apiRequest<{ facilities: CampusFacilityRecord[] }>('/api/v1/services/directory'),
    ])
      .then(([l, d]) => {
        if (!active) return;
        setLaundry(l.facilities);
        setDirectory(d.facilities);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load campus services');
      });

    if (getStoredSession()) {
      apiRequest<{ requests: HostelRequestRecord[] }>('/api/v1/hostel/requests')
        .then((res) => {
          if (active) setHostelRequests(res.requests);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, []);

  async function handleSubscribeLaundry(id: string) {
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/services/laundry/${id}/subscribe`, { method: 'POST' });
      setNotice('Subscribed to Tier 1 laundry availability alerts for this block.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to subscribe');
    }
  }

  async function handleCleaningRequest() {
    if (!session || hostelBusy) return;
    setHostelBusy(true);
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
      setHostelBusy(false);
    }
  }

  async function handleMaintenanceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session || hostelBusy || !maintDescription.trim()) return;
    setHostelBusy(true);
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
      setHostelBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl text-white">
          Laundry Tracking, Hostel Support &amp; Directory
        </h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Live machine availability, hostel room cleaning &amp; maintenance dispatch, and campus
          opening hours.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border vitsy-slide-down border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border vitsy-slide-down border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Hostel Room Cleaning &amp; Maintenance</h2>
          </div>
          {session && (
            <StatusBadge
              label={
                hasHostelLocation
                  ? `${session.user.hostelBlock} · Room ${session.user.roomNumber}`
                  : 'Setup Required'
              }
              tone={hasHostelLocation ? 'good' : 'warn'}
            />
          )}
        </div>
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
          <div className="flex flex-col justify-between gap-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs">
            <div>
              <h3 className="text-sm font-bold text-white">Room Cleaning Dispatch</h3>
              <p className="mt-1 text-[#d4d4dc]">
                Queues a cleaning notice for your saved hostel block and room to the block WhatsApp desk.
              </p>
            </div>
            <button
              type="button"
              disabled={!session || !hasHostelLocation || hostelBusy}
              onClick={() => void handleCleaningRequest()}
              className="inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded border border-[#d9772c]/70 bg-[#16161c] px-3 text-xs font-semibold text-white hover:bg-[#3d342b] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#fdd633]" aria-hidden="true" />
              {!session
                ? 'Sign in to Request'
                : !hasHostelLocation
                  ? 'Save Block & Room Above'
                  : 'Request Room Cleaning'}
            </button>
          </div>

          <form
            onSubmit={(e) => void handleMaintenanceSubmit(e)}
            className="space-y-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
          >
            <h3 className="text-sm font-bold text-white">Report Room Maintenance</h3>
            <div className="grid gap-2 sm:grid-cols-[140px_1fr]">
              <select
                aria-label="Maintenance category"
                value={maintCategory}
                onChange={(e) => setMaintCategory(e.target.value as MaintenanceCategory)}
                className="h-8 rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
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
                className="h-8 rounded border border-[#272730] bg-black px-2.5 text-xs text-white placeholder:text-[#9e9eae]"
              />
            </div>
            <MaintenancePhotoPicker photo={maintPhoto} onChange={setMaintPhoto} />
            <button
              type="submit"
              disabled={!session || !hasHostelLocation || hostelBusy || !maintDescription.trim()}
              className="inline-flex h-8 cursor-pointer items-center rounded border border-[#3f3f4d] bg-black px-3 text-xs font-semibold text-white hover:bg-[#16161c] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!session
                ? 'Sign in to Submit'
                : !hasHostelLocation
                  ? 'Save Block & Room Above'
                  : 'Submit Maintenance Ticket'}
            </button>
          </form>
        </div>

        {session && hostelRequests.length > 0 && (
          <div className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#9e9eae]">
              Recent Hostel Requests
            </h3>
            <div className="space-y-2">
              {hostelRequests.slice(0, 5).map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272730]/60 pb-2 last:border-b-0 last:pb-0"
                >
                  <div>
                    <span className="font-semibold text-white">
                      {req.type === 'CLEANING' ? 'Cleaning' : `Maintenance (${req.category ?? 'OTHER'})`}
                    </span>
                    <span className="ml-2 font-mono-tabular text-[#9e9eae]">
                      Room {req.roomNumber}
                    </span>
                    {req.description && (
                      <p className="mt-0.5 text-[#d4d4dc]">{req.description}</p>
                    )}
                  </div>
                  <StatusBadge
                    label={req.deliveryStatus}
                    tone={req.deliveryStatus === 'SENT' ? 'good' : req.deliveryStatus === 'FAILED' ? 'danger' : 'warn'}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <WashingMachine className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
          <h2 className="font-anton text-lg tracking-wide text-white">Hostel Laundry Rooms</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {laundry.map((fac) => (
            <div
              key={fac.id}
              className="flex flex-col justify-between gap-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">{fac.name}</h3>
                  <p className="mt-1 font-mono-tabular text-[#9e9eae]">
                    {fac.blockCode} · Update source: {fac.source}
                  </p>
                </div>
                <StatusBadge
                  label={`${fac.availableMachines}/${fac.totalMachines} free · ${fac.status}`}
                  tone={fac.status === 'AVAILABLE' ? 'good' : 'warn'}
                />
              </div>
              <button
                type="button"
                disabled={!session}
                onClick={() => void handleSubscribeLaundry(fac.id)}
                className="inline-flex h-8 w-fit cursor-pointer items-center rounded border border-[#3f3f4d] bg-black px-3 text-xs font-semibold text-white hover:bg-[#16161c] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {session ? 'Notify When Machine Frees' : 'Sign in to Subscribe'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Campus Directory</h2>
          </div>
          <select
            aria-label="Filter campus directory by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              void loadServices(e.target.value);
            }}
            className="h-9 rounded border border-[#272730] bg-[#0c0c0f] px-3 text-xs text-white"
          >
            <option value="">All Categories</option>
            <option value="CAFE">Cafes</option>
            <option value="SPORTS_COURT">Sports Courts</option>
            <option value="LIBRARY">Libraries</option>
            <option value="GYM">Gyms</option>
            <option value="ATM">ATMs</option>
            <option value="MEDICAL">Medical</option>
          </select>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {directory.map((item) => (
            <div
              key={item.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-white">{item.name}</h3>
                <StatusBadge
                  label={item.isAvailable ? 'Open' : 'Closed'}
                  tone={item.isAvailable ? 'good' : 'danger'}
                />
              </div>
              <p className="mt-1.5 text-[#d4d4dc]">{item.locationText}</p>
              <p className="mt-1 font-mono-tabular text-[#9e9eae]">{item.openHours}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
