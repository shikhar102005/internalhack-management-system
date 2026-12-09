import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  BedDouble, Bell, BookOpen, Bus, Clock, Compass, LayoutDashboard, Package, Upload,
  Utensils, WashingMachine, type LucideIcon,
} from 'lucide-react';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import './late-hour.css';

const icons: Record<string, LucideIcon> = {
  navigation: Compass, overview: LayoutDashboard, dining: Utensils, academics: BookOpen,
  utilities: Package, transport: Bus, services: WashingMachine, hostel: BedDouble,
  notifications: Bell,
};
const fields = ['Faculty', 'Venue Type', 'Work Related to', 'Brief Detail'];
const schedule = ['From Date', 'To Date', 'From Time', 'To Time'];

function lerpHex(a: string, b: string, t: number): string {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  const rgb = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function ScrollDominoes({
  forceTrigger = false,
  onComplete,
}: {
  forceTrigger?: boolean;
  onComplete?: () => void;
}) {
  const run = useRef<HTMLDivElement>(null);
  const [fallen, setFallen] = useState(0);
  const count = 10;
  const completedRef = useRef(false);
  const targetRef = useRef(0);
  const shownRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const el = run.current;
    if (!el) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    function advance() {
      timerRef.current = undefined;
      if (shownRef.current >= targetRef.current) return;
      shownRef.current = motion?.matches ? targetRef.current : shownRef.current + 1;
      setFallen(shownRef.current);
      if (shownRef.current >= count && !completedRef.current) {
        completedRef.current = true;
        onComplete?.();
      }
      timerRef.current = window.setTimeout(advance, 86);
    }

    const measure = () => {
      const { top, height } = el.getBoundingClientRect();
      const spacing = (height * 66.59) / 674;
      if (!spacing) return;
      const visible = Math.floor((window.innerHeight * 0.89 - top) / spacing) + 1;
      targetRef.current = Math.max(targetRef.current, Math.min(count, visible));
      if (timerRef.current === undefined) advance();
    };

    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(timerRef.current);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [onComplete]);

  useEffect(() => {
    if (!forceTrigger) return;
    targetRef.current = count;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    function step() {
      timerRef.current = undefined;
      if (shownRef.current >= targetRef.current) return;
      shownRef.current = motion?.matches ? targetRef.current : shownRef.current + 1;
      setFallen(shownRef.current);
      if (shownRef.current >= count && !completedRef.current) {
        completedRef.current = true;
        onComplete?.();
      }
      timerRef.current = window.setTimeout(step, 86);
    }
    if (timerRef.current === undefined) step();
  }, [forceTrigger, onComplete]);

  return (
    <div ref={run} className="domino-run pink" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const edge = lerpHex('#fd8df1', '#fb6600', index / (count - 1));
        const face = lerpHex(edge, '#ffffff', 0.36);
        return (
          <span
            key={index}
            className="domino"
            data-fallen={index < fallen}
            style={
              {
                '--i': index,
                '--tile-edge': edge,
                '--tile-face': face,
              } as CSSProperties
            }
          >
            <span className="yellow-tile" />
          </span>
        );
      })}
    </div>
  );
}

export function LateHourSection({ chainFromGreen = false }: { chainFromGreen?: boolean }) {
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [orangeChainTriggered, setOrangeChainTriggered] = useState(false);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (window.location.hash === '#late-hour-request') section.current?.scrollIntoView();
  }, []);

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
    <section className="late-hour" id="late-hour-request" ref={section} tabIndex={-1} aria-labelledby="late-hour-heading">
      <div className="late-stage">
        <nav className="late-menu" aria-label="Dashboard sections">
          <div className="late-menu-links">
            {DASHBOARD_NAV_ITEMS.map(item => {
              if (item.id === 'events') return (
                <a key="late-hour" href="#late-hour-request" aria-current="page"><Clock aria-hidden="true" />Late Hour Request</a>
              );
              const Icon = icons[item.id];
              return <Link key={item.id} to={item.to}>{Icon && <Icon aria-hidden="true" />}
                {item.id === 'services' ? 'Laundry and Directory' : item.label}
              </Link>;
            })}
          </div>
        </nav>
        <ScrollDominoes
          forceTrigger={chainFromGreen}
          onComplete={() => setOrangeChainTriggered(true)}
        />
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
        <DominoRun
          color="orange"
          direction="ltr"
          externalTrigger={orangeChainTriggered}
        />
      </div>
    </section>
  );
}
