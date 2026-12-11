import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BedDouble, Bell, BookOpen, Bus, CalendarDays, Clock, Compass,
  LayoutDashboard, Package, PackageSearch, Utensils, WashingMachine, X, type LucideIcon,
} from 'lucide-react';
import { apiRequest, getStoredSession, resolveApiUrl, vtopFeedsEndpoint, type HostelRequestRecord, type NotificationRecord } from '../lib/api.ts';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import { isLandingLog, lostFoundPostedEvent, type RequestPriority } from '../../../shared/notification-events.ts';
import type { AcademicCalendarResult, AcademicCalendarSnapshot } from '../../../shared/academic-calendar.ts';
import { usePrivateTimetable, type LocalTimetableFeed } from './academics/VtopTimetable.tsx';
import { validVtopSlot, type VtopDaySlot } from './academics/vtop-day.ts';
import type { Timetable } from './academics/data.ts';
import { parseVtopFeed } from './events/vtop-feed.ts';
import { classActivity, registeredEventActivity, retainScheduleNotices, sortLandingActivity, type CampusRegistration, type RecentUpdateItem } from './landing-activity.ts';
import './late-hour.css';

const icons: Record<string, LucideIcon> = {
  navigation: Compass, overview: LayoutDashboard, dining: Utensils, academics: BookOpen,
  utilities: Package, transport: Bus, events: CalendarDays, services: WashingMachine,
  hostel: BedDouble, 'ns-autofill': Clock, notifications: Bell,
};

const updateIcons: Record<RecentUpdateItem['kind'], LucideIcon> = {
  'lost-found': PackageSearch, laundry: WashingMachine, hostel: BedDouble, notification: Bell,
  class: BookOpen, event: CalendarDays, saturday: CalendarDays,
};

function ownRequest(id: string, createdAt?: string): RequestPriority {
  const time = Date.parse(createdAt ?? '');
  return { id, createdAt: Number.isFinite(time) ? new Date(time).toISOString() : null };
}

function laundryDate(value?: string) {
  const parts = value?.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (parts) return `${parts[3]}-${parts[2]}-${parts[1]}T00:00:00+05:30`;
  return value?.match(/^\d{4}-\d{2}-\d{2}(?:$|T)/) ? value : undefined;
}

async function watchLandingAlerts(token: string, signal: AbortSignal, onAlert: () => void) {
  const response = await fetch(resolveApiUrl('/api/v1/notifications/stream'), {
    headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
    cache: 'no-store', signal,
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) return;

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      if (frames.some((frame) => frame.startsWith('event: notification') || frame.startsWith('event: ' + lostFoundPostedEvent))) onAlert();
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

interface RecentReportsResponse {
  items?: Array<{
    id: string;
    kind: 'LOST' | 'FOUND';
    status: string;
    title: string;
    createdAt?: string;
    reporter?: { id: string };
    locationNote?: string;
    pendingMatches?: number;
    _count?: { lostMatches?: number; foundMatches?: number };
  }>;
}

function dismissalKey(accountId: string) {
  return 'vitsy-landing-dismissed:' + accountId;
}

function readDismissed(accountId: string | undefined): Set<string> {
  if (!accountId) return new Set();
  try {
    const data: unknown = JSON.parse(localStorage.getItem(dismissalKey(accountId)) ?? '[]');
    return new Set(Array.isArray(data) ? data.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

function scheduleNotices(accountId: string, notices: RecentUpdateItem[], now: number, read: Set<string>) {
  const key = 'vitsy-landing-schedule:' + accountId;
  let previous: RecentUpdateItem[] = [];
  try {
    const cached: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (Array.isArray(cached)) previous = cached.filter((item) => item &&
      (item.kind === 'event' || item.kind === 'saturday') && typeof item.id === 'string' &&
      typeof item.title === 'string' && typeof item.detail === 'string' && typeof item.to === 'string' &&
      (item.to === '/dashboard/events' || item.to.startsWith('/dashboard/events?') || item.to === '/dashboard/academics?view=calendar'));
  } catch { /* Schedule notices can still be shown from their source. */ }
  const result = retainScheduleNotices(previous, notices, now, read);
  try {
    sessionStorage.setItem(key, JSON.stringify(result));
  } catch { /* Storage can be disabled by the browser. */ }
  return result;
}

function manualSlots({ occupiedSlots }: Timetable) {
  const time = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map((value) => String(value).padStart(2, '0')).join(':');
  return occupiedSlots.map(({ course, dayOfWeek, startMinute, endMinute, slotCode, roomCode }) => ({
    courseCode: course.code, courseTitle: course.title, dayOfWeek, slotCode,
    startTime: time(startMinute), endTime: time(endMinute), roomCode: roomCode ?? undefined,
  })).filter(validVtopSlot);
}

interface LaundryUpdate {
  id?: string;
  orderNo?: string;
  date?: string;
  status?: string;
  clothesCount?: string;
}

interface ChotaDhobiUpdateResponse {
  connected?: boolean;
  inProgressWashes?: LaundryUpdate[];
  createdWashes?: LaundryUpdate[];
}

interface ChainNode {
  left: string;
  top: string;
  angle: number;
}

const S_CURVE_NODES: ChainNode[] = (() => {
  const nodes: ChainNode[] = [];
  const step = 4.62;
  const r = 8.8;
  const topY = 4.5;
  const corner1Cx = 41.2; // 41.2 + 8.8 = 50.0 vertical corridor
  const corner1Cy = topY + r; // 13.3
  const vertX = corner1Cx + r; // 50.0
  const vertCount = 8;
  const corner2Cy = corner1Cy + (vertCount + 1) * step; // 54.88
  const corner2Cx = vertX + r; // 58.8
  const botY = corner2Cy + r; // 59.06

  // 1. Top horizontal run (left to right, uniform 4.62cqw spacing)
  for (let i = 0; i < 9; i++) {
    const x = corner1Cx - (8 - i) * step;
    nodes.push({ left: `${x.toFixed(2)}%`, top: `${topY.toFixed(2)}cqw`, angle: 0 });
  }

  // 2. Top-center quarter-circle arc (3 equal arc-length steps)
  for (const deg of [-60, -30, 0]) {
    const rad = (deg * Math.PI) / 180;
    const x = corner1Cx + r * Math.cos(rad);
    const y = corner1Cy + r * Math.sin(rad);
    nodes.push({ left: `${x.toFixed(2)}%`, top: `${y.toFixed(2)}cqw`, angle: deg + 90 });
  }

  // 3. Vertical corridor between yellow menu and blue updates panel
  for (let i = 1; i <= vertCount; i++) {
    const y = corner1Cy + i * step;
    nodes.push({ left: `${vertX.toFixed(2)}%`, top: `${y.toFixed(2)}cqw`, angle: 90 });
  }

  // 4. Bottom-center quarter-circle arc turning smoothly rightward (includes entry at 180°)
  for (const deg of [180, 150, 120, 90]) {
    const rad = (deg * Math.PI) / 180;
    const x = corner2Cx + r * Math.cos(rad);
    const y = corner2Cy + r * Math.sin(rad);
    nodes.push({ left: `${x.toFixed(2)}%`, top: `${y.toFixed(2)}cqw`, angle: deg - 90 });
  }

  // 5. Bottom horizontal run (below blue updates panel, uniform 4.62cqw spacing)
  for (let i = 1; i <= 7; i++) {
    const x = corner2Cx + i * step;
    nodes.push({ left: `${x.toFixed(2)}%`, top: `${botY.toFixed(2)}cqw`, angle: 0 });
  }

  return nodes;
})();

function lerpHex(a: string, b: string, t: number): string {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  const rgb = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function getChainColor(index: number, total: number): { edge: string; face: string } {
  const stops = ['#55d89a', '#78c7d4', '#fd8df1', '#fb6600', '#fdb933'];
  const scaled = (index / Math.max(1, total - 1)) * (stops.length - 1);
  const seg = Math.min(stops.length - 2, Math.floor(scaled));
  const edge = lerpHex(stops[seg]!, stops[seg + 1]!, scaled - seg);
  const face = lerpHex(edge, '#ffffff', 0.36);
  return { edge, face };
}

function ConnectedDominoChain({ forceTrigger = false }: { forceTrigger?: boolean }) {
  const run = useRef<HTMLDivElement>(null);
  const [fallen, setFallen] = useState<ReadonlySet<number>>(new Set());
  const pending = useRef(new Map<number, number>());

  useEffect(() => {
    const timers = pending.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  function topple(start: number) {
    const count = S_CURVE_NODES.length;
    const immediate = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (let step = 0; step < count - start; step++) {
      const i = start + step;
      if (fallen.has(i) || pending.current.has(i)) continue;
      const delay = immediate ? 0 : step * 72;
      const timer = window.setTimeout(() => {
        pending.current.delete(i);
        setFallen((prev) => new Set(prev).add(i));
      }, delay);
      pending.current.set(i, timer);
    }
  }

  useEffect(() => {
    const el = run.current;
    if (!el) return;
    let triggered = false;
    const triggerOnce = () => {
      if (triggered) return;
      triggered = true;
      topple(0);
    };
    const checkScroll = () => {
      const { top, bottom } = el.getBoundingClientRect();
      if (top < window.innerHeight * 0.85 && bottom > 0) {
        triggerOnce();
      }
    };
    checkScroll();
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                triggerOnce();
              }
            },
            { threshold: 0.12 },
          )
        : null;
    observer?.observe(el);
    window.addEventListener('scroll', checkScroll, { passive: true, capture: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', checkScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (forceTrigger) topple(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceTrigger]);

  return (
    <div
      ref={run}
      className="domino-run connected-chain"
      role="group"
      aria-label="Connected green to pink to orange domino chain"
    >
      {S_CURVE_NODES.map((node, index) => {
        const { edge, face } = getChainColor(index, S_CURVE_NODES.length);
        return (
          <button
            type="button"
            key={index}
            className="domino chain-domino"
            data-fallen={fallen.has(index)}
            style={
              {
                left: node.left,
                top: node.top,
                '--angle': `${node.angle}deg`,
                '--tile-edge': edge,
                '--tile-face': face,
                zIndex: S_CURVE_NODES.length - index,
              } as CSSProperties
            }
            aria-label={`Topple connected domino ${index + 1}`}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch') topple(index);
            }}
            onClick={() => topple(index)}
          >
            <span className="domino-upright" aria-hidden="true" />
            <span className="domino-fallen" aria-hidden="true">
              <span className="domino-fallen-face" />
              <span className="domino-fallen-edge" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LateHourSection({
  review = false,
  chainFromGreen = false,
}: {
  review?: boolean;
  chainFromGreen?: boolean;
}) {
  const [reviewPanel, setReviewPanel] = useState<'modules' | 'request'>('modules');
  const [session, setSession] = useState(getStoredSession);
  const token = session?.accessToken;
  const accountId = session?.user.id;
  const { accessKey } = usePrivateTimetable(accountId ?? 'guest');
  const [dismissed, setDismissed] = useState(() => readDismissed(accountId));
  const [now, setNow] = useState(Date.now);
  const [updatesState, setUpdatesState] = useState<{
    token: string;
    items: RecentUpdateItem[];
    slots: VtopDaySlot[];
    calendar?: AcademicCalendarSnapshot;
  }>();
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (review) section.current?.focus({ preventScroll: true });
    else if (window.location.hash === '#late-hour-request') section.current?.scrollIntoView();
  }, [review]);

  useEffect(() => {
    const syncAuth = () => {
      const next = getStoredSession();
      setSession(next);
      setDismissed(readDismissed(next?.user.id));
    };
    window.addEventListener('vit-auth-changed', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('vit-auth-changed', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    let request: AbortController | undefined;
    const stream = new AbortController();
    let pendingRefresh: number | undefined;

    async function fetchUpdates() {
      if (document.visibilityState === 'hidden') return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      const collected: RecentUpdateItem[] = [];
      const [alertResult, lostResult, dhobiResult, hostelResult, vtop, calendar, events, privateTimetable] = await Promise.allSettled([
        apiRequest<{ notifications: NotificationRecord[] }>('/api/v1/notifications?view=landing', { token, signal, renewSession: true }),
        apiRequest<RecentReportsResponse>('/api/v1/utilities/lost-found', {
          token,
          signal,
        }),
        apiRequest<ChotaDhobiUpdateResponse>('/api/v1/services/chota-dhobi', {
          token,
          signal,
        }),
        apiRequest<{ requests?: HostelRequestRecord[] }>('/api/v1/hostel/requests', {
          token,
          signal,
        }),
        apiRequest<{ timetable?: LocalTimetableFeed; events?: unknown }>(vtopFeedsEndpoint, { token, signal }),
        apiRequest<AcademicCalendarResult>('/api/v1/integration/vtop/calendar', { token, signal }),
        apiRequest<{ events?: CampusRegistration[] }>('/api/v1/events?upcomingOnly=false&registeredOnly=true', { token, signal }),
        accessKey ? apiRequest<LocalTimetableFeed>('/__vitsy/vtop-timetable', { token: accessKey, signal }) : null,
      ]);

      if (signal.aborted) return;
      const vtopFeeds = vtop.status === 'fulfilled' ? vtop.value : undefined;
      const privateSlots = privateTimetable.status === 'fulfilled' ? privateTimetable.value?.snapshot?.slots : undefined;
      let slots = (privateSlots ?? vtopFeeds?.timetable?.snapshot?.slots ?? []).filter(validVtopSlot);
      if (!slots.length) {
        const local = await apiRequest<Timetable>('/api/v1/academics/timetable/free-slots', { token, signal }).catch(() => null);
        if (Array.isArray(local?.occupiedSlots)) slots = manualSlots(local);
      }
      const cachedCalendar = calendar.status === 'fulfilled' && calendar.value.state === 'ready' ? calendar.value.calendar : undefined;
      let registeredVtop: ReturnType<typeof parseVtopFeed>['snapshot'] = null;
      if (vtopFeeds?.events) {
        try { registeredVtop = parseVtopFeed(vtopFeeds.events).snapshot; } catch { /* Other sources can still load. */ }
      }
      const eventItems = registeredEventActivity(events.status === 'fulfilled' ? events.value.events ?? [] : [], registeredVtop?.events ?? []);
      const registeredEvents = new Map(eventItems.map((item) => [item.id, item]));
      const readEvents = new Set<string>();

      const matchedReports = new Set<string>();
      if (alertResult.status === 'fulfilled') {
        for (const alert of alertResult.value.notifications ?? []) {
          if (isLandingLog(alert)) continue;
          if (alert.eventType === 'EVENT_REGISTERED' && alert.payload?.eventId) {
            const eventKey = 'event-' + alert.payload.eventId;
            if (alert.isRead) readEvents.add(eventKey);
            const event = registeredEvents.get(eventKey);
            if (event) {
              if (alert.isRead) registeredEvents.delete(eventKey);
              else event.notificationId = alert.id;
              continue;
            }
          }
          const isMatch = alert.eventType === 'LOST_FOUND_MATCH';
          if (isMatch) {
            for (const reportId of [alert.payload?.lostItemId, alert.payload?.foundItemId, alert.requestPriority?.id]) {
              if (reportId) matchedReports.add(reportId);
            }
          }
          if (alert.isRead) continue;
          const matchId = alert.payload?.matchId;
          collected.push({
            id: 'alert-' + alert.id,
            kind: isMatch ? 'lost-found' : 'notification',
            title: alert.title,
            detail: alert.body,
            to: isMatch && matchId ? '/dashboard/utilities?match=' + encodeURIComponent(matchId) : '/dashboard/notifications',
            requestPriority: alert.requestPriority,
            createdAt: alert.createdAt,
            notificationId: alert.id,
          });
        }
      }

      if (lostResult.status === 'fulfilled') {
        for (const item of lostResult.value.items ?? []) {
          if (matchedReports.has(item.id)) continue;
          if (item.reporter && item.reporter.id !== accountId && (item.status === 'OPEN' || item.status === 'MATCHED')) {
            collected.push({
              id: 'lost-found-post-' + item.id,
              kind: 'lost-found',
              title: (item.kind === 'LOST' ? 'Lost · ' : 'Found · ') + item.title,
              detail: item.locationNote || 'New Lost & Found report',
              to: '/dashboard/utilities?post=' + encodeURIComponent(item.id),
              createdAt: item.createdAt,
            });
            continue;
          }
          const matchCount = item.pendingMatches ?? item._count?.lostMatches ?? 0;
          if (item.reporter?.id === accountId && item.kind === 'LOST' && (item.status === 'MATCHED' || matchCount > 0)) {
            collected.push({
              id: `lf-${item.id}`,
              kind: 'lost-found',
              title: `Someone may have found "${item.title}"`,
              detail: matchCount > 0 ? `${matchCount} pending match — check Lost & Found` : 'Match reported',
              to: '/dashboard/utilities',
              requestPriority: ownRequest(item.id, item.createdAt),
              createdAt: item.createdAt,
            });
          }
        }
      }

      if (dhobiResult.status === 'fulfilled' && dhobiResult.value.connected) {
        const washes = [
          ...(dhobiResult.value.inProgressWashes ?? []),
          ...(dhobiResult.value.createdWashes ?? []),
        ];
        for (const wash of washes) {
          const status = wash.status?.trim() || 'Active';
          const readyToCollect = /ready|collect|done|completed|dispatch/i.test(status);
          const id = `wash-${wash.orderNo ?? wash.id ?? status}`;
          collected.push({
            id,
            kind: 'laundry',
            title: readyToCollect
              ? `Laundry #${wash.orderNo ?? 'order'} is ready to collect`
              : `Laundry #${wash.orderNo ?? 'order'} is ${status}`,
            detail: wash.clothesCount ? `${wash.clothesCount} clothes · ${status}` : status,
            to: '/dashboard/services',
            requestPriority: ownRequest(id, laundryDate(wash.date)),
          });
        }
      }

      if (hostelResult.status === 'fulfilled') {
        for (const req of hostelResult.value.requests ?? []) {
          const status = req.deliveryStatus.toLowerCase();
          if (status !== 'failed') {
            collected.push({
              id: `hostel-${req.id}`,
              kind: 'hostel',
              title: `Hostel ${req.type === 'CLEANING' ? 'cleaning' : 'maintenance'} (${status})`,
              detail: req.description || req.room || 'View hostel ticket',
              to: '/dashboard/hostel',
              requestPriority: ownRequest(req.id, req.createdAt),
            });
          }
        }
      }

      if (!signal.aborted) {
        const checkedAt = Date.now();
        const saturdayNotices = classActivity([], cachedCalendar, checkedAt);
        const scheduled = [...registeredEvents.values(), ...saturdayNotices];
        collected.push(...(accountId
          ? scheduleNotices(accountId, scheduled, checkedAt, new Set([...readDismissed(accountId), ...readEvents]))
          : scheduled));
        const items = [...new Map(collected.map((item) => [item.id, item])).values()];
        setUpdatesState({ token: token!, items, slots, calendar: cachedCalendar });
      }
    }

    void fetchUpdates();
    if (!review) {
      void watchLandingAlerts(token, stream.signal, () => {
        window.clearTimeout(pendingRefresh);
        pendingRefresh = window.setTimeout(() => void fetchUpdates(), 200);
      }).catch(() => {
        // Polling continues when the stream is unavailable.
      });
    }
    const timer = window.setInterval(() => void fetchUpdates(), 60_000);
    window.addEventListener('focus', fetchUpdates);
    return () => {
      request?.abort();
      stream.abort();
      window.clearTimeout(pendingRefresh);
      window.clearInterval(timer);
      window.removeEventListener('focus', fetchUpdates);
    };
  }, [token, review, accountId, accessKey]);

  useEffect(() => {
    if (!token) return;
    let timeout: number;
    function tick() {
      window.clearTimeout(timeout);
      const time = Date.now();
      setNow(time);
      timeout = window.setTimeout(tick, 60_000 - time % 60_000);
    }
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [token]);

  const updates = token && updatesState?.token === token
    ? sortLandingActivity([...updatesState.items, ...classActivity(updatesState.slots, updatesState.calendar, now).filter(({ kind }) => kind === 'class')]
        .filter(({ id }) => !dismissed.has(id)), now)
    : [];

  function clearUpdate(update: RecentUpdateItem) {
    if (!accountId || !token) return;
    const next = new Set([...dismissed, update.id]);
    setDismissed(next);
    try {
      localStorage.setItem(dismissalKey(accountId), JSON.stringify([...next].slice(-1000)));
    } catch { /* The alert is cleared for this visit when storage is unavailable. */ }
    if (update.notificationId) void apiRequest('/api/v1/notifications/' + encodeURIComponent(update.notificationId), {
      token, renewSession: true, method: 'PATCH', body: JSON.stringify({ isRead: true }), keepalive: true,
    }).catch(() => undefined);
  }

  function openUpdate(event: MouseEvent<HTMLAnchorElement>, update: RecentUpdateItem) {
    if (!event.defaultPrevented) clearUpdate(update);
  }

  return (
    <section className="late-hour" id="late-hour-request" ref={section} tabIndex={-1}
      aria-labelledby={review ? undefined : 'late-hour-heading'} aria-label={review ? 'Campus dashboard sections' : undefined}>
      {review && <header className="late-review-header">
        <Link to="/">Home</Link>
        <nav aria-label="Dashboard preview panels">
          <button type="button" aria-pressed={reviewPanel === 'modules'} onClick={() => setReviewPanel('modules')}>Modules</button>
          <button type="button" aria-pressed={reviewPanel === 'request'} onClick={() => setReviewPanel('request')}>Recent Updates</button>
        </nav>
      </header>}
      <div className={`late-stage${review ? ` late-review-${reviewPanel}` : ''}`}>
        <nav className="late-menu" aria-label="Dashboard sections">
          <div className="late-menu-links">
            {DASHBOARD_NAV_ITEMS.map((item) => {
              const Icon = icons[item.id];
              return (
                <Link key={item.id} to={item.to}>
                  {Icon && <Icon aria-hidden="true" />}
                  {item.id === 'services' ? 'Laundry and Directory' : item.label}
                </Link>
              );
            })}
          </div>
        </nav>
        <ConnectedDominoChain forceTrigger={chainFromGreen} />
        <div className="late-request">
          <h2 id="late-hour-heading">Recent Updates</h2>
          <div className="late-details recent-updates-box" role="region" aria-label="Recent updates">
            {updates.length === 0 ? (
              <p className="recent-updates-empty">Nothing new is happening in your life</p>
            ) : (
              <ul className="recent-updates-list">
                {updates.map((update) => {
                  const UpdateIcon = updateIcons[update.kind];
                  return (
                    <li key={update.id} className="recent-update-row">
                      <Link to={update.to} className="recent-update-item" onClick={(event) => openUpdate(event, update)}>
                        <UpdateIcon aria-hidden="true" />
                        <span className="recent-update-copy">
                          <strong>{update.title}</strong>
                          <small>{update.detail}</small>
                        </span>
                        {update.requestPriority && <span className="recent-update-priority">My request</span>}
                        {update.kind === 'class' && <span className="recent-update-priority">Class</span>}
                        {update.kind === 'event' && <span className="recent-update-priority">Registered event</span>}
                        <ArrowRight className="recent-update-arrow" aria-hidden="true" />
                      </Link>
                      <button type="button" className="recent-update-clear" aria-label={`Clear notification for ${update.title}`}
                        onClick={() => clearUpdate(update)}><X aria-hidden="true" /></button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
