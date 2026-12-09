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

function ScrollDominoes() {
  const run = useRef<HTMLDivElement>(null);
  const [fallen, setFallen] = useState(0);
  const count = 10;

  useEffect(() => {
    const el = run.current;
    if (!el) return;
    let target = 0, shown = 0;
    let timer: number | undefined;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    function advance() {
      timer = undefined;
      if (shown >= target) return;
      shown = motion?.matches ? target : shown + 1;
      setFallen(shown);
      timer = window.setTimeout(advance, 86);
    }
    const measure = () => {
      const { top, height } = el.getBoundingClientRect();
      const spacing = height * 66.59 / 674;
      if (!spacing) return;
      const visible = Math.floor((window.innerHeight * 0.89 - top) / spacing) + 1;
      target = Math.max(target, Math.min(count, visible));
      if (timer === undefined) advance();
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, []);

  return <div ref={run} className="domino-run pink" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <span key={index} className="domino" data-fallen={index < fallen} style={{ '--i': index } as CSSProperties}>
        <span className="yellow-tile" />
      </span>
    ))}
  </div>;
}

export function LateHourSection({ review = false }: { review?: boolean }) {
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
        <ScrollDominoes />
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
        <DominoRun color="orange" />
      </div>
    </section>
  );
}
