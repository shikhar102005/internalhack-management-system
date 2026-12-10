import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, MapPin, Play, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DashboardPages } from '../../components/DashboardPage.tsx';
import { ApiRequestError, apiRequest, vtopFeedsEndpoint } from '../../lib/api.ts';
import { createVtopDemoEvents, parseVtopFeed, vtopFeedEndpoint, type VtopFeed } from './vtop-feed.ts';

const captureFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export function VtopEvents({ active, demo, accessToken }: { active: boolean; demo: boolean; accessToken?: string }) {
  const [feed, setFeed] = useState<VtopFeed>();
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [regFeedback, setRegFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [demoEvents] = useState(createVtopDemoEvents);
  const snapshot = feed?.snapshot;
  const events = snapshot?.events ?? (demo && !accessToken ? demoEvents : []);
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
        const options = { signal: controller.signal, cache: 'no-store' } as const;
        const next = accessToken
          ? parseVtopFeed((await apiRequest<{ events: unknown }>(vtopFeedsEndpoint, { ...options, token: accessToken, renewSession: true })).events)
          : parseVtopFeed(await apiRequest<unknown>(vtopFeedEndpoint, options));
        if (!controller.signal.aborted) setFeed((current) => accessToken ? next : {
          ...next, snapshot: next.snapshot ?? current?.snapshot ?? null,
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          const blocked = error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
          setFeed((current) => ({ state: 'unavailable', snapshot: blocked ? null : current?.snapshot ?? null }));
        }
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
  }, [accessToken, active, revision]);

  const reconnect = feed?.state === 'needs-sign-in';
  const unavailable = feed?.state === 'unavailable';

  async function handleDirectRegister(event: { id: string; title: string }) {
    if (registeringId) return;
    if (!accessToken) {
      setRegFeedback({
        ok: false,
        text: 'Sign in with your VIT email and connect VTOP in Alerts & Account to register directly.',
      });
      return;
    }
    setRegisteringId(event.id);
    setRegFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        portalMessage?: string;
        durationMs: number;
      }>('/api/v1/integration/vtop/events/register', {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({
          eventId: /^[A-Z]{2,8}\d{6,20}$/i.test(event.id) ? event.id : undefined,
          title: event.title,
        }),
      });
      setRegFeedback({
        ok: res.ok,
        text: `${event.title}: ${res.portalMessage ?? res.message} (${res.durationMs}ms)`,
      });
    } catch (err: unknown) {
      setRegFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Direct VTOP registration failed.',
      });
    } finally {
      setRegisteringId(null);
    }
  }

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
          demo && !accessToken ? <><strong>Sample data</strong> · {events.length} demo events</> : <strong>VTOP feed</strong>}
        {reconnect && <span>VTOP needs a new sign-in. {snapshot && 'Showing the last successful sync.'}</span>}
        {unavailable && snapshot && <span>Latest sync unavailable. Showing the last successful sync.</span>}
        <span>Register on VTOP under <strong>Events → Event Registration</strong>.</span>
      </p>
      {regFeedback && (
        <div
          role={regFeedback.ok ? 'status' : 'alert'}
          className={`dash-feedback ${regFeedback.ok ? '' : 'dash-error'} dash-row dash-between`}
        >
          <div className="dash-row">
            {regFeedback.ok ? <CheckCircle2 aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}
            <span>{regFeedback.text}</span>
          </div>
          {!regFeedback.ok && accessToken && (
            <Link className="dash-button" to="/dashboard/notifications" style={{ whiteSpace: 'nowrap' }}>
              Reconnect VTOP
            </Link>
          )}
        </div>
      )}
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
              <button
                type="button"
                className="events-button"
                disabled={registeringId === event.id}
                onClick={() => void handleDirectRegister(event)}
              >
                <Play aria-hidden="true" />
                <span>{registeringId === event.id ? 'Registering on VTOP…' : 'Register via VTOP'}</span>
              </button>
            </div>
          </article>
        )} />
      {accessToken && <Link className="events-button events-secondary" to="/dashboard/notifications">
        {snapshot ? 'Sync in Alerts & Account' : 'Connect VTOP in Alerts & Account'}
      </Link>}
    </div>
  );
}
