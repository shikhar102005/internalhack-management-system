import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  BedDouble, Bell, BookOpen, Bus, Clock, Compass, LayoutDashboard, Package, Upload,
  Utensils, WashingMachine, type LucideIcon,
} from 'lucide-react';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import './late-hour.css';

const icons: Record<string, LucideIcon> = {
  navigation: Compass, overview: LayoutDashboard, dining: Utensils, academics: BookOpen,
  utilities: Package, transport: Bus, services: WashingMachine, hostel: BedDouble,
  'ns-autofill': Clock, notifications: Bell,
};
const fields = ['Faculty', 'Venue Type', 'Work Related to', 'Brief Detail'];
const schedule = ['From Date', 'To Date', 'From Time', 'To Time'];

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

  // 3. Vertical corridor between yellow menu and blue form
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

  // 5. Bottom horizontal run (below blue form, uniform 4.62cqw spacing)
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
    const checkScroll = () => {
      const { top } = el.getBoundingClientRect();
      if (top < window.innerHeight * 0.72) {
        topple(0);
      }
    };
    checkScroll();
    window.addEventListener('scroll', checkScroll, { passive: true });
    return () => window.removeEventListener('scroll', checkScroll);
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
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [reviewPanel, setReviewPanel] = useState<'modules' | 'request'>('modules');
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (review) section.current?.focus({ preventScroll: true });
    else if (window.location.hash === '#late-hour-request') section.current?.scrollIntoView();
  }, [review]);

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const valid = /^(image\/png|image\/jpeg)$/.test(file.type) ||
      (!file.type && /\.(png|jpe?g)$/i.test(file.name));
    setError(valid ? '' : 'Choose a PNG or JPG image.');
    setFilename(valid ? file.name : '');
    if (!valid) event.target.value = '';
  }

  return (
    <section className="late-hour" id="late-hour-request" ref={section} tabIndex={-1}
      aria-labelledby={review ? undefined : 'late-hour-heading'} aria-label={review ? 'Campus dashboard sections' : undefined}>
      {review && <header className="late-review-header">
        <Link to="/">Home</Link>
        <nav aria-label="Dashboard preview panels">
          <button type="button" aria-pressed={reviewPanel === 'modules'} onClick={() => setReviewPanel('modules')}>Modules</button>
          <button type="button" aria-pressed={reviewPanel === 'request'} onClick={() => setReviewPanel('request')}>Late Hour Request</button>
        </nav>
      </header>}
      <div className={`late-stage${review ? ` late-review-${reviewPanel}` : ''}`}>
        <nav className="late-menu" aria-label="Dashboard sections">
          <div className="late-menu-links">
            {DASHBOARD_NAV_ITEMS.map(item => {
              if (item.id === 'events' && !review) return (
                <a key="late-hour" href="#late-hour-request" aria-current="page"><Clock aria-hidden="true" />Late Hour Request</a>
              );
              const Icon = icons[item.id];
              return <Link key={item.id} to={item.to}>{Icon && <Icon aria-hidden="true" />}
                {item.id === 'services' ? 'Laundry and Directory' : item.label}
              </Link>;
            })}
          </div>
        </nav>
        <ConnectedDominoChain forceTrigger={chainFromGreen} />
        <div className="late-request">
          <h2 id="late-hour-heading">Late Hour Request</h2>
          <label className="late-upload">
            <Upload aria-hidden="true" /><span>{filename || 'Upload image (png/jpg)'}</span>
            <input type="file" accept="image/png,image/jpeg" aria-label="Upload image (png/jpg)" onChange={selectFile} />
          </label>
          {error && <p className="file-error" role="alert">{error}</p>}
          <div className="late-details" role="group" aria-label="Late hour request details">
            {fields.map(label => <input key={label} aria-label={label} placeholder={label} />)}
            <div className="late-schedule">
              {schedule.map(label => <input key={label} aria-label={label} placeholder={label} />)}
            </div>
            <button disabled title="Submission will be available when the campus request service is connected.">APPLY</button>
          </div>
        </div>
      </div>
    </section>
  );
}
