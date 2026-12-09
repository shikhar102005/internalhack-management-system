import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, MapPin, RefreshCw, Search } from 'lucide-react';
import { DashboardPages } from '../../components/DashboardPage.tsx';
import { createVtopDemoEvents, parseVtopFeed, vtopFeedEndpoint, vtopPortalUrl, type VtopFeed } from './vtop-feed.ts';

const captureFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export function VtopEvents({ active, demo }: { active: boolean; demo: boolean }) {
  const [feed, setFeed] = useState<VtopFeed>();
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [demoEvents] = useState(createVtopDemoEvents);
  const snapshot = feed?.snapshot;
  const events = snapshot?.events ?? (demo ? demoEvents : []);
  const term = query.trim().toLowerCase();
  const visible = events.filter(({ title, organizer, venue }) =>
    [title, organizer, venue].some((value) => value?.toLowerCase().includes(term)));

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let pending = false;

    async function readFeed() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(vtopFeedEndpoint, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Local VTOP feed unavailable');
        const next = parseVtopFeed(await response.json());
        if (!controller.signal.aborted) setFeed((current) => ({ ...next, snapshot: next.snapshot ?? current?.snapshot ?? null }));
      } catch {
        if (!controller.signal.aborted) setFeed((current) => ({ state: 'unavailable', snapshot: current?.snapshot ?? null }));
      } finally {
        pending = false;
      }
    }

    void readFeed();
    const interval = window.setInterval(() => void readFeed(), 60_000);
    window.addEventListener('focus', readFeed);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', readFeed);
    };
  }, [active, revision]);

  const reconnect = feed?.state === 'needs-sign-in';
  const unavailable = feed?.state === 'unavailable';

  return (
    <div className="events-board events-vtop-board">
      <div className="events-toolbar">
        <label className="events-search">
          <Search aria-hidden="true" />
          <span className="sr-only">Search VTOP events</span>
          <input type="search" placeholder="Search VTOP events…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button className="events-button events-secondary" type="button" onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw aria-hidden="true" /> Refresh view
        </button>
      </div>
      <p className="events-vtop-status" role="status">
        {snapshot ? <><strong>Last synced</strong> · <time dateTime={snapshot.capturedAt}>{captureFormat.format(new Date(snapshot.capturedAt))} IST</time></> :
          demo ? <><strong>Sample data</strong> · {events.length} demo events</> : <strong>VTOP feed</strong>}
        {reconnect && <span>VTOP needs a new sign-in. {snapshot && 'Showing the last successful sync.'}</span>}
        {unavailable && snapshot && <span>Latest sync unavailable. Showing the last successful sync.</span>}
        <span>Register on VTOP under <strong>Events → Event Registration</strong>.</span>
      </p>
      <DashboardPages key={`${term}:${snapshot?.capturedAt ?? 'sample'}`} items={visible} label="VTOP event" limit={2}
        empty={term ? 'No events match your search.' : snapshot ? 'VTOP listed no upcoming events.' :
          feed ? 'The first VTOP sync is pending.' : 'Checking the VTOP feed…'}
        renderItem={(event) => (
          <article className="events-card" key={event.id}>
            <div className="events-card-heading">
              <div className="events-card-icon"><CalendarDays aria-hidden="true" /></div>
              <div>{event.organizer && <span className="events-category">{event.organizer}</span>}<h2>{event.title}</h2></div>
            </div>
            {(event.eventDate || event.eventTime) && <p className="events-meta"><CalendarDays aria-hidden="true" />
              {[event.eventDate, event.eventTime].filter(Boolean).join(' · ')}
            </p>}
            {event.venue && <p className="events-meta"><MapPin aria-hidden="true" />{event.venue}</p>}
            {event.registrationDate && <p className="events-description">Registration · {event.registrationDate}</p>}
            <div className="events-card-footer">
              <a className="events-button" href={vtopPortalUrl} target="_blank" rel="noopener noreferrer">
                Open VTOP to register <ArrowUpRight aria-hidden="true" />
              </a>
            </div>
          </article>
        )} />
    </div>
  );
}
