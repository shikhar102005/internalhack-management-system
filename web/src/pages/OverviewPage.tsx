import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BedDouble,
  CalendarDays,
  LayoutGrid,
  MapPin,
  WashingMachine,
} from 'lucide-react';
import { DashboardPage } from '../components/DashboardPage.tsx';
import { hasSavedHostelLocation, useSyncedHostelSession } from '../components/HostelRoomSetupCard.tsx';
import {
  apiRequest,
  vtopFeedsEndpoint,
  type HostelRequestRecord,
  type StoredSession,
} from '../lib/api.ts';
import { defaultTimetableDay, timetableDays } from './academics/TimetableDayPicker.tsx';
import { timetableClock, vtopDaySessions, type VtopDaySlot } from './academics/vtop-day.ts';

interface OverviewTimetableState {
  loading: boolean;
  semester?: string;
  slots: VtopDaySlot[];
}

interface OverviewDhobiSummary {
  connected: boolean;
  summary?: {
    createdWash?: string;
    inProgress?: string;
    remainingWash?: string;
  };
  createdWashes?: Array<{ orderNo?: string; status?: string; clothesCount?: string }>;
  inProgressWashes?: Array<{ orderNo?: string; status?: string; clothesCount?: string }>;
}

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LIVE_CLASS_COLORS = ['#7ce8a0', '#f2cf5e', '#f1a7f1', '#6d9df6'] as const;

function currentIstTime(): { day: number; hhmm: string } {
  const now = new Date();
  const weekday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    timeZone: 'Asia/Kolkata',
  }).format(now);
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).format(now);
  const idx = timetableDays.indexOf(weekday);
  return { day: idx >= 0 ? idx + 1 : 1, hhmm };
}

function isValidSlot(value: unknown): value is VtopDaySlot {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<VtopDaySlot>;
  return (
    typeof slot.courseCode === 'string' &&
    typeof slot.courseTitle === 'string' &&
    typeof slot.dayOfWeek === 'number' &&
    Number.isInteger(slot.dayOfWeek) &&
    slot.dayOfWeek >= 1 &&
    slot.dayOfWeek <= 7 &&
    typeof slot.startTime === 'string' &&
    TIME_PATTERN.test(slot.startTime) &&
    typeof slot.endTime === 'string' &&
    TIME_PATTERN.test(slot.endTime) &&
    slot.endTime > slot.startTime
  );
}

function firstNameFrom(session: StoredSession | null): string {
  const raw = session?.user.fullName?.trim();
  if (raw) {
    const first = raw.split(/\s+/)[0];
    if (first) return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  }
  const emailLocal = session?.user.vitEmail?.split('@')[0]?.split('.')[0];
  if (emailLocal) return emailLocal.charAt(0).toUpperCase() + emailLocal.slice(1).toLowerCase();
  return 'Student';
}

export function OverviewPage() {
  const [session] = useSyncedHostelSession();
  const token = session?.accessToken;
  const hasHostel = hasSavedHostelLocation(session);
  const firstName = firstNameFrom(session);

  const [selectedDay, setSelectedDay] = useState<number>();
  const [istNow, setIstNow] = useState(currentIstTime);

  useEffect(() => {
    const timer = window.setInterval(() => setIstNow(currentIstTime()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [timetableState, setTimetableState] = useState<{
    token: string;
    loading: boolean;
    semester?: string;
    slots: VtopDaySlot[];
  }>();
  const [hostelState, setHostelState] = useState<{
    token: string;
    loading: boolean;
    requests: HostelRequestRecord[];
  }>();
  const [dhobiState, setDhobiState] = useState<{
    token: string;
    loading: boolean;
    data: OverviewDhobiSummary | null;
  }>();

  useEffect(() => {
    if (!token) return;

    let active = true;
    const controller = new AbortController();

    void apiRequest<{
      timetable?: {
        snapshot?: {
          source?: string;
          semester?: string;
          slots?: unknown[];
        } | null;
      };
    }>(vtopFeedsEndpoint, {
      token,
      renewSession: true,
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (feed) => {
        if (!active) return;
        const snapshot = feed?.timetable?.snapshot;
        const vtopSlots = Array.isArray(snapshot?.slots) ? snapshot.slots.filter(isValidSlot) : [];
        if (snapshot?.source === 'VTOP' && vtopSlots.length > 0) {
          setTimetableState({
            token,
            loading: false,
            semester: snapshot.semester,
            slots: vtopSlots,
          });
          return;
        }
        try {
          const fallback = await apiRequest<{ occupiedSlots?: unknown[] }>(
            '/api/v1/academics/timetable/free-slots?includeSaturday=true&minDurationMinutes=30',
            { token, signal: controller.signal },
          );
          if (!active) return;
          const savedSlots = Array.isArray(fallback?.occupiedSlots)
            ? fallback.occupiedSlots.filter(isValidSlot)
            : [];
          setTimetableState({ token, loading: false, slots: savedSlots });
        } catch {
          if (active) setTimetableState({ token, loading: false, slots: [] });
        }
      })
      .catch(() => {
        if (active) setTimetableState({ token, loading: false, slots: [] });
      });

    void apiRequest<{ requests?: HostelRequestRecord[] }>('/api/v1/hostel/requests', {
      token,
      signal: controller.signal,
    })
      .then((res) => {
        if (active) {
          setHostelState({
            token,
            loading: false,
            requests: Array.isArray(res.requests) ? res.requests : [],
          });
        }
      })
      .catch(() => {
        if (active) setHostelState({ token, loading: false, requests: [] });
      });

    void apiRequest<OverviewDhobiSummary>('/api/v1/services/chota-dhobi', {
      token,
      signal: controller.signal,
    })
      .then((res) => {
        if (active) setDhobiState({ token, loading: false, data: res });
      })
      .catch(() => {
        if (active) setDhobiState({ token, loading: false, data: null });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [token]);

  const timetable: OverviewTimetableState = !token
    ? { loading: false, slots: [] }
    : timetableState?.token === token
      ? timetableState
      : { loading: true, slots: [] };
  const hostelLoading = Boolean(token) && hostelState?.token !== token;
  const hostelRequests = token && hostelState?.token === token ? hostelState.requests : [];
  const dhobiLoading = Boolean(token) && dhobiState?.token !== token;
  const dhobi = token && dhobiState?.token === token ? dhobiState.data : null;

  const lastDay = timetable.slots.reduce((max, slot) => Math.max(max, slot.dayOfWeek), 6);
  const day =
    selectedDay && selectedDay <= lastDay
      ? selectedDay
      : defaultTimetableDay(timetable.slots, lastDay);
  const daySlots = vtopDaySessions(timetable.slots, day);
  const dayChoices = timetableDays.slice(0, lastDay);

  const latestHostel = hostelRequests[0];
  const activeWash = dhobi?.createdWashes?.[0] ?? dhobi?.inProgressWashes?.[0];

  return (
    <DashboardPage
      title={session ? `Welcome ${firstName}` : 'Welcome'}
      icon={LayoutGrid}
      color="yellow"
    >
      <div className="dash-panel space-y-4">
        <section className="dash-card" aria-labelledby="overview-timetable-title">
          <div className="dash-row dash-between">
            <div className="dash-row">
              <CalendarDays aria-hidden="true" />
              <h2 id="overview-timetable-title">Timetable</h2>
              {timetable.semester && <span className="dash-chip">{timetable.semester}</span>}
            </div>
            <Link to="/dashboard/academics?view=timetable" className="dash-link dash-row">
              Full timetable <ArrowRight aria-hidden="true" />
            </Link>
          </div>

          <nav
            className="dash-row"
            style={{ flexWrap: 'wrap', gap: '6px' }}
            aria-label="Timetable days"
          >
            {dayChoices.map((dayName, idx) => (
              <button
                key={dayName}
                type="button"
                aria-label={dayName}
                aria-pressed={day === idx + 1}
                onClick={() => setSelectedDay(idx + 1)}
                className={`dash-button${day === idx + 1 ? ' dash-primary' : ''}`}
                style={{ minHeight: '32px', padding: '4px 10px' }}
              >
                {dayName.slice(0, 3)}
              </button>
            ))}
          </nav>

          {!session ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="dash-meta">
                Sign in with your VIT email to view your synced VTOP timetable.
              </p>
              <Link to="/login" className="dash-button dash-primary">
                Sign in
              </Link>
            </div>
          ) : timetable.loading ? (
            <p className="dash-meta" role="status">
              Loading your timetable…
            </p>
          ) : timetable.slots.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="dash-meta">
                No timetable synced yet. Connect VTOP in Alerts &amp; Account or add classes in
                Academics.
              </p>
              <Link to="/dashboard/notifications" className="dash-link dash-row">
                Connect VTOP <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          ) : daySlots.length === 0 ? (
            <p className="dash-meta">No classes scheduled for {timetableDays[day - 1]}.</p>
          ) : (
            <div className="grid gap-2.5 pt-1 sm:grid-cols-2 lg:grid-cols-3">
              {daySlots.map((slot, slotIdx) => {
                const isLive =
                  day === istNow.day &&
                  istNow.hhmm >= slot.startTime &&
                  istNow.hhmm < slot.endTime;
                const liveBg = isLive
                  ? LIVE_CLASS_COLORS[slotIdx % LIVE_CLASS_COLORS.length]
                  : '#ffffff';
                return (
                  <article
                    key={JSON.stringify([
                      slot.dayOfWeek,
                      slot.startTime,
                      slot.courseCode,
                      slot.slotCode,
                      slot.roomCode,
                      slot.classType,
                    ])}
                    className="border-2 border-[#16151c] p-2.5 transition-colors"
                    style={{ backgroundColor: liveBg }}
                    aria-current={isLive ? 'time' : undefined}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-xs font-bold">
                        {timetableClock(slot.startTime)} – {timetableClock(slot.endTime)}
                      </span>
                      <div className="flex items-center gap-1">
                        {isLive && (
                          <span className="border border-[#16151c] bg-[#16151c] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                            Live now
                          </span>
                        )}
                        {slot.classType && <span className="dash-chip">{slot.classType}</span>}
                      </div>
                    </div>
                    <p className="mt-1 font-bold leading-snug">{slot.courseTitle}</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-[#16151c]/80">
                      <span>
                        {[
                          slot.slotCode,
                          slot.courseTitle !== slot.courseCode ? slot.courseCode : undefined,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {slot.roomCode && (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#16151c]">
                          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                          {slot.roomCode}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <div className="dash-cards">
          <section className="dash-card" aria-labelledby="overview-hostel-title">
            <header className="dash-row dash-between">
              <div className="dash-row">
                <BedDouble aria-hidden="true" />
                <h2 id="overview-hostel-title">Hostel</h2>
              </div>
              {hasHostel && (
                <span className="dash-chip dash-chip-good">
                  {session?.user.hostelBlock} · Room {session?.user.roomNumber}
                </span>
              )}
            </header>

            {!session ? (
              <p className="dash-meta">
                Sign in to queue room cleaning and hostel maintenance tickets.
              </p>
            ) : !hasHostel ? (
              <p className="dash-meta">
                Save your hostel block and room number once to request cleaning or repairs.
              </p>
            ) : hostelLoading ? (
              <p className="dash-meta" role="status">
                Loading hostel requests…
              </p>
            ) : latestHostel ? (
              <p>
                <strong>
                  {latestHostel.type === 'CLEANING' ? 'Room Cleaning' : 'Maintenance'} ·{' '}
                  {latestHostel.deliveryStatus}
                </strong>
                <span className="dash-meta block">
                  {hostelRequests.length} ticket(s) ·{' '}
                  {latestHostel.description ||
                    latestHostel.room ||
                    `${session?.user.hostelBlock} Room ${latestHostel.roomNumber ?? session?.user.roomNumber}`}
                </span>
              </p>
            ) : (
              <p className="dash-meta">
                Room saved ({session?.user.hostelBlock} · {session?.user.roomNumber}). No active
                cleaning or maintenance tickets.
              </p>
            )}

            <Link to="/dashboard/hostel" className="dash-link dash-row">
              Open hostel <ArrowRight aria-hidden="true" />
            </Link>
          </section>

          <section className="dash-card" aria-labelledby="overview-laundry-title">
            <header className="dash-row dash-between">
              <div className="dash-row">
                <WashingMachine aria-hidden="true" />
                <h2 id="overview-laundry-title">Laundry</h2>
              </div>
              {dhobi?.connected && (
                <span className="dash-chip dash-chip-good">
                  {dhobi.summary?.remainingWash ?? '—'} washes left
                </span>
              )}
            </header>

            {!session ? (
              <p className="dash-meta">
                Sign in to check your Chota Dhobi wash balance, orders, and QR codes.
              </p>
            ) : dhobiLoading ? (
              <p className="dash-meta" role="status">
                Loading laundry status…
              </p>
            ) : dhobi?.connected ? (
              <p>
                <strong>
                  Created: {dhobi.summary?.createdWash ?? '0'} · In Progress:{' '}
                  {dhobi.summary?.inProgress ?? '0'}
                </strong>
                <span className="dash-meta block">
                  {activeWash
                    ? `Active order #${activeWash.orderNo || '—'} · ${activeWash.status ?? 'Active'}`
                    : 'No active wash orders right now.'}
                </span>
              </p>
            ) : (
              <p className="dash-meta">
                Connect your Chota Dhobi account to create washes, track orders, and view QR codes.
              </p>
            )}

            <Link to="/dashboard/services" className="dash-link dash-row">
              Open laundry <ArrowRight aria-hidden="true" />
            </Link>
          </section>
        </div>
      </div>
    </DashboardPage>
  );
}
