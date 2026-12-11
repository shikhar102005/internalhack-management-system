import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BedDouble, Bell, BookOpen, Bus, CalendarDays, Clock, Compass,
  LayoutDashboard, Package, PackageSearch, Utensils, WashingMachine, type LucideIcon,
} from 'lucide-react';
import { apiRequest, getStoredSession, type HostelRequestRecord } from '../lib/api.ts';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import './late-hour.css';

const icons: Record<string, LucideIcon> = {
  navigation: Compass, overview: LayoutDashboard, dining: Utensils, academics: BookOpen,
  utilities: Package, transport: Bus, events: CalendarDays, services: WashingMachine,
  hostel: BedDouble, 'ns-autofill': Clock, notifications: Bell,
};

interface RecentUpdateItem {
  id: string;
  title: string;
  detail: string;
  to: string;
  kind: 'lost-found' | 'laundry' | 'hostel';
}

interface LostFoundMineResponse {
  items?: Array<{
    id: string;
    kind: 'LOST' | 'FOUND';
    status: string;
    title: string;
    _count?: { lostMatches?: number; foundMatches?: number };
  }>;
}

interface ChotaDhobiUpdateResponse {
  connected?: boolean;
  inProgressWashes?: Array<{ orderNo?: string; status?: string; clothesCount?: string }>;
  createdWashes?: Array<{ orderNo?: string; status?: string; clothesCount?: string }>;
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
  const [token, setToken] = useState(() => getStoredSession()?.accessToken);
  const [updatesState, setUpdatesState] = useState<{
    token: string;
    items: RecentUpdateItem[];
  }>();
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (review) section.current?.focus({ preventScroll: true });
    else if (window.location.hash === '#late-hour-request') section.current?.scrollIntoView();
  }, [review]);

  useEffect(() => {
    const syncAuth = () => setToken(getStoredSession()?.accessToken);
    window.addEventListener('vit-auth-changed', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('vit-auth-changed', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const controller = new AbortController();

    async function fetchUpdates() {
      const collected: RecentUpdateItem[] = [];
      const [lostResult, dhobiResult, hostelResult] = await Promise.allSettled([
        apiRequest<LostFoundMineResponse>('/api/v1/utilities/lost-found?mine=true', {
          token,
          signal: controller.signal,
        }),
        apiRequest<ChotaDhobiUpdateResponse>('/api/v1/services/chota-dhobi', {
          token,
          signal: controller.signal,
        }),
        apiRequest<{ requests?: HostelRequestRecord[] }>('/api/v1/hostel/requests', {
          token,
          signal: controller.signal,
        }),
      ]);

      if (lostResult.status === 'fulfilled') {
        for (const item of lostResult.value.items ?? []) {
          const matchCount = item._count?.lostMatches ?? 0;
          if (item.kind === 'LOST' && (item.status === 'MATCHED' || matchCount > 0)) {
            collected.push({
              id: `lf-${item.id}`,
              kind: 'lost-found',
              title: `Someone may have found "${item.title}"`,
              detail: matchCount > 0 ? `${matchCount} pending match — check Lost & Found` : 'Match reported',
              to: '/dashboard/utilities',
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
          collected.push({
            id: `wash-${wash.orderNo ?? status}`,
            kind: 'laundry',
            title: readyToCollect
              ? `Laundry #${wash.orderNo ?? 'order'} is ready to collect`
              : `Laundry #${wash.orderNo ?? 'order'} is ${status}`,
            detail: wash.clothesCount ? `${wash.clothesCount} clothes · ${status}` : status,
            to: '/dashboard/services',
          });
        }
      }

      if (hostelResult.status === 'fulfilled') {
        for (const req of (hostelResult.value.requests ?? []).slice(0, 2)) {
          const status = req.deliveryStatus.toLowerCase();
          if (status !== 'failed') {
            collected.push({
              id: `hostel-${req.id}`,
              kind: 'hostel',
              title: `Hostel ${req.type === 'CLEANING' ? 'cleaning' : 'maintenance'} (${status})`,
              detail: req.description || req.room || 'View hostel ticket',
              to: '/dashboard/hostel',
            });
          }
        }
      }

      if (active) {
        setUpdatesState({ token: token!, items: collected });
      }
    }

    void fetchUpdates();
    const timer = window.setInterval(() => void fetchUpdates(), 60_000);
    window.addEventListener('focus', fetchUpdates);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', fetchUpdates);
    };
  }, [token]);

  const updates = token && updatesState?.token === token ? updatesState.items : [];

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
                  const UpdateIcon =
                    update.kind === 'lost-found'
                      ? PackageSearch
                      : update.kind === 'laundry'
                        ? WashingMachine
                        : BedDouble;
                  return (
                    <li key={update.id}>
                      <Link to={update.to} className="recent-update-item">
                        <UpdateIcon aria-hidden="true" />
                        <span className="recent-update-copy">
                          <strong>{update.title}</strong>
                          <small>{update.detail}</small>
                        </span>
                        <ArrowRight className="recent-update-arrow" aria-hidden="true" />
                      </Link>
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
