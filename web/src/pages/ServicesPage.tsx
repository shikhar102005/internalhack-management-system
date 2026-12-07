import { useEffect, useState } from 'react';
import { Building2, WashingMachine } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type CampusFacilityRecord,
  type LaundryFacilityRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function ServicesPage() {
  const [laundry, setLaundry] = useState<LaundryFacilityRecord[]>([]);
  const [directory, setDirectory] = useState<CampusFacilityRecord[]>([]);
  const [category, setCategory] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const session = getStoredSession();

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#f3ece3]">
          Laundry Tracking &amp; Campus Directory
        </h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Live machine availability (automated IoT webhooks + staff/student reports) and campus
          opening hours.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-[#2f7b50] bg-[#1d3326] px-4 py-2.5 text-xs text-[#8fe2b0]">
          {notice}
        </div>
      )}

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <WashingMachine className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#f3ece3]">Hostel Laundry Rooms</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {laundry.map((fac) => (
            <div
              key={fac.id}
              className="flex flex-col justify-between gap-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#f3ece3]">{fac.name}</h3>
                  <p className="mt-1 font-mono-tabular text-[#a69888]">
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
                className="inline-flex h-8 w-fit cursor-pointer items-center rounded border border-[#5a4d40] bg-[#1a1714] px-3 text-xs font-semibold text-[#f3ece3] hover:bg-[#322b24] disabled:cursor-not-allowed disabled:opacity-50"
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
            <Building2 className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Campus Directory</h2>
          </div>
          <select
            aria-label="Filter campus directory by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              void loadServices(e.target.value);
            }}
            className="h-9 rounded border border-[#3d342b] bg-[#241f1a] px-3 text-xs text-[#f3ece3]"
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
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-[#f3ece3]">{item.name}</h3>
                <StatusBadge
                  label={item.isAvailable ? 'Open' : 'Closed'}
                  tone={item.isAvailable ? 'good' : 'danger'}
                />
              </div>
              <p className="mt-1.5 text-[#c4b6a6]">{item.locationText}</p>
              <p className="mt-1 font-mono-tabular text-[#a69888]">{item.openHours}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
