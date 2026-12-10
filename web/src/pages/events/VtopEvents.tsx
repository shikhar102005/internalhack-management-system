import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, MapPin, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DashboardPages } from '../../components/DashboardPage.tsx';
import { ApiRequestError, apiRequest, vtopFeedsEndpoint } from '../../lib/api.ts';
import { createVtopDemoEvents, parseVtopFeed, vtopPortalUrl, type VtopEvent, type VtopFeed } from './vtop-feed.ts';

const captureFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export function VtopEvents({ active, demo, accessToken }: { active: boolean; demo: boolean; accessToken?: string }) {
  const [feedState, setFeedState] = useState<{ token: string; feed: VtopFeed }>();
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [confirmState, setConfirmState] = useState<{ token: string; id: string } | null>(null);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [noticeState, setNoticeState] = useState<{ token: string; text: string; error?: boolean }>();
  const [demoEvents] = useState(createVtopDemoEvents);
  const feed = accessToken && feedState?.token === accessToken ? feedState.feed : undefined;
  const confirmId = accessToken && confirmState?.token === accessToken ? confirmState.id : null;
  const notice = accessToken && noticeState?.token === accessToken ? noticeState : undefined;
  const snapshot = feed?.snapshot;
  const events = snapshot?.events ?? (demo && !accessToken ? demoEvents : []);
  const term = query.trim().toLowerCase();
  const visible = events.filter(({ title, organizer, venue }) =>
    [title, organizer, venue].some((value) => value?.toLowerCase().includes(term)));

  useEffect(() => {
    if (!active || !accessToken) return;
    const token = accessToken;
    const controller = new AbortController();
    let pending = false;

    async function readFeed() {
      if (pending) return;
      pending = true;
      try {
        const options = { signal: controller.signal, cache: 'no-store' } as const;
        const next = parseVtopFeed(
          (await apiRequest<{ events: unknown }>(vtopFeedsEndpoint, { ...options, token, renewSession: true })).events
        );
        if (!controller.signal.aborted) setFeedState({ token, feed: next });
      } catch (error) {
        if (!controller.signal.aborted) {
          const blocked = error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
          setFeedState((current) => ({
            token,
            feed: {
              state: 'unavailable',
              snapshot: blocked || current?.token !== token ? null : current.feed.snapshot ?? null,
            },
          }));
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
  const liveSession = Boolean(accessToken && feed?.state === 'ready');

  async function syncFromVtop() {
    if (!accessToken || syncing || registeringId) return;
    const token = accessToken;
    setSyncing(true);
    setNoticeState(undefined);
    try {
      const response = await apiRequest<{ status: string; message?: string }>('/api/v1/integration/vtop/sync-events', {
        method: 'POST',
        token,
        renewSession: true,
        body: JSON.stringify({}),
      });
      if (response.status === 'CAPTCHA_REQUIRED') {
        setNoticeState({
          token,
          text: 'VTOP requested a CAPTCHA. Open Alerts & Account below to complete sync.',
          error: true,
        });
      } else {
        setNoticeState({ token, text: response.message ?? 'Synced latest events from VTOP.' });
      }
      setRevision((value) => value + 1);
    } catch (error) {
      setNoticeState({
        token,
        text: error instanceof Error ? error.message : 'Could not sync VTOP events. Try again in Alerts & Account.',
        error: true,
      });
    } finally {
      setSyncing(false);
    }
  }

  async function registerOnVtop(event: VtopEvent) {
    if (!accessToken || registeringId) return;
    const token = accessToken;
    setRegisteringId(event.id);
    setNoticeState(undefined);
    try {
      const response = await apiRequest<{ registered: boolean; alreadyRegistered?: boolean; message: string }>(
        '/api/v1/integration/vtop/events/register',
        {
          method: 'POST',
          token,
          renewSession: true,
          body: JSON.stringify({ eventId: event.id, title: event.title }),
        }
      );
      setFeedState((current) => current?.token === token && current.feed.snapshot ? {
        token,
        feed: {
          ...current.feed,
          snapshot: {
            ...current.feed.snapshot,
            events: current.feed.snapshot.events.map((item) =>
              item.id === event.id ? { ...item, registered: true } : item),
          },
        },
      } : current);
      setConfirmState(null);
      setNoticeState({ token, text: response.message });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not register on VTOP. Try again.';
      setConfirmState(null);
      setNoticeState({ token, text: message, error: true });
      if (error instanceof ApiRequestError && error.status === 409) {
        setRevision((value) => value + 1);
      }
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
        {accessToken && (
          <button
            className="events-button"
            type="button"
            disabled={syncing || Boolean(registeringId)}
            onClick={() => void syncFromVtop()}
          >
            <RefreshCw aria-hidden="true" /> {syncing ? 'Syncing VTOP…' : 'Sync from VTOP'}
          </button>
        )}
      </div>
      <p className="events-vtop-status" role="status">
        {snapshot ? <><strong>Last synced</strong> · <time dateTime={snapshot.capturedAt}>{captureFormat.format(new Date(snapshot.capturedAt))} IST</time></> :
          demo && !accessToken ? <><strong>Sample data</strong> · {events.length} demo events</> : <strong>VTOP feed</strong>}
        {reconnect && <span>VTOP needs a new sign-in. {snapshot && 'Showing the last successful sync.'}</span>}
        {unavailable && snapshot && <span>Latest sync unavailable. Showing the last successful sync.</span>}
        <span>
          {liveSession
            ? 'Live VTOP session active — register directly from VITSY.'
            : <>Register on VTOP under <strong>Events → Event Registration</strong>.</>}
        </span>
      </p>
      {notice && (
        <p className={`events-feedback${notice.error ? ' events-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
          {notice.text}
        </p>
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
              {event.registered ? (
                <span className="events-confirmed">Registered</span>
              ) : liveSession ? (
                confirmId === event.id ? (
                  <div className="events-confirm" role="group" aria-label={`Confirm registration for ${event.title}`}>
                    <p className="events-description">Do you want to register for <strong>{event.title}</strong>?</p>
                    <div className="events-actions">
                      <button
                        type="button"
                        className="events-button"
                        disabled={Boolean(registeringId)}
                        onClick={() => void registerOnVtop(event)}
                      >
                        {registeringId === event.id ? 'Registering on VTOP…' : 'Confirm registration'}
                      </button>
                      <button
                        type="button"
                        className="events-button events-secondary"
                        disabled={Boolean(registeringId)}
                        onClick={() => setConfirmState(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="events-button"
                    disabled={Boolean(registeringId)}
                    onClick={() => {
                      if (!accessToken) return;
                      setNoticeState(undefined);
                      setConfirmState({ token: accessToken, id: event.id });
                    }}
                  >
                    Register on VTOP
                  </button>
                )
              ) : (
                <a className="events-button" href={vtopPortalUrl} target="_blank" rel="noopener noreferrer">
                  Open VTOP to register <ArrowUpRight aria-hidden="true" />
                </a>
              )}
            </div>
          </article>
        )} />
      {accessToken && <Link className="events-button events-secondary" to="/dashboard/notifications">
        {snapshot ? 'Sync in Alerts & Account' : 'Connect VTOP in Alerts & Account'}
      </Link>}
    </div>
  );
}
