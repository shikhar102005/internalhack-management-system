import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, MapPin, RefreshCw } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiRequestError, apiRequest } from '../../lib/api.ts';
import { messageFrom } from './data.ts';
import { defaultTimetableDay, TimetableDayPicker, timetableDays } from './TimetableDayPicker.tsx';
import { timetableClock, vtopDaySessions, type VtopDaySlot } from './vtop-day.ts';

const endpoint = '/__vitsy/vtop-timetable';
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const keyPattern = /^[a-f0-9]{64}$/;
const syncedAt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

function validSlot(value: unknown): value is VtopDaySlot {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<VtopDaySlot>;
  return typeof slot.courseCode === 'string' && typeof slot.courseTitle === 'string' &&
    typeof slot.dayOfWeek === 'number' && Number.isInteger(slot.dayOfWeek) && slot.dayOfWeek >= 1 && slot.dayOfWeek <= 7 &&
    typeof slot.startTime === 'string' && time.test(slot.startTime) &&
    typeof slot.endTime === 'string' && time.test(slot.endTime) && slot.endTime > slot.startTime &&
    [slot.slotCode, slot.roomCode, slot.classType].every((value) => value === undefined || typeof value === 'string');
}

interface LocalTimetableFeed {
  state: 'ready' | 'needs-sign-in' | 'unavailable' | 'not-connected' | 'connecting' | 'session-expired' | 'access-denied' | 'request-failed';
  snapshot: {
    source: 'VTOP';
    capturedAt: string;
    semester: string;
    slots: VtopDaySlot[];
  } | null;
}

export function usePrivateTimetable(accountId: string) {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const storageKey = `vitsy-private-timetable:${accountId}`;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const fragment = new URLSearchParams(hash.slice(1));
  const key = fragment.get('vtopTimetable');
  const fromLink = local && key && keyPattern.test(key) ? key : null;
  const attachKey = accountId !== 'guest' && fragment.get('attach') === '1' ? fromLink : null;
  const accessKey = local ? fromLink ?? sessionStorage.getItem(storageKey) : null;
  const finishAttachment = useCallback(() => {
    void navigate({ pathname, search }, { replace: true });
  }, [navigate, pathname, search]);

  useEffect(() => {
    if (!fromLink || attachKey) return;
    sessionStorage.setItem(storageKey, fromLink);
    finishAttachment();
  }, [attachKey, fromLink, finishAttachment, storageKey]);

  function forget() {
    sessionStorage.removeItem(storageKey);
    void navigate({ pathname, search }, { replace: true });
  }

  return { accessKey, attachKey, finishAttachment, forget, local };
}

export function AttachVtopTimetable({ credential, privateKey, onFinish }: { credential: string; privateKey: string; onFinish: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function attach() {
    setBusy(true);
    setError('');
    try {
      await apiRequest(endpoint, {
        method: 'POST', token: credential, renewSession: true, headers: { 'X-VITSY-Timetable-Link': privateKey },
      });
      onFinish();
    } catch (failure) {
      setError(messageFrom(failure, 'Couldn’t link this timetable.'));
      setBusy(false);
    }
  }

  return <section className="academic-state">
    <h2>Link a VTOP timetable</h2>
    <p>Attach this captured timetable to your current VITSY account.</p>
    <div className="academic-row">
      <button type="button" className="academic-button" disabled={busy} onClick={() => void attach()}>{busy ? 'Linking…' : 'Link timetable'}</button>
      <button type="button" className="academic-button academic-secondary" disabled={busy} onClick={onFinish}>Cancel</button>
    </div>
    {error && <p className="academic-error" role="alert">{error}</p>}
  </section>;
}

export function VtopTimetable({ credential, account = false, onClose }: { credential: string; account?: boolean; onClose?: () => void }) {
  const [selectedDay, setDay] = useState<number>();
  const [version, setVersion] = useState(0);
  const [feed, setFeed] = useState<LocalTimetableFeed>();
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function check() {
      let delay = 60_000;
      try {
        const next = await apiRequest<LocalTimetableFeed>(endpoint, { token: credential, renewSession: account, cache: 'no-store', signal });
        if (!signal.aborted) {
          setFeed(next);
          setError('');
          if (next.state === 'connecting') delay = 2000;
        }
      } catch (failure) {
        if (!signal.aborted) {
          const blocked = account ? blockedSession(failure) : undefined;
          setFeed((current) => blocked ?? { state: 'request-failed', snapshot: current?.snapshot ?? null });
        }
      } finally {
        if (!signal.aborted) {
          setLoading(false);
          timer = window.setTimeout(() => void check(), delay);
        }
      }
    }
    void check();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [account, credential, version]);

  async function connect() {
    setStarting(true);
    setError('');
    try {
      await apiRequest(endpoint, { method: 'POST', token: credential, renewSession: true });
      setFeed((current) => ({ state: 'connecting', snapshot: current?.snapshot ?? null }));
      setVersion((value) => value + 1);
    } catch (failure) {
      const blocked = blockedSession(failure);
      if (blocked) setFeed(blocked);
      else setError(messageFrom(failure, 'Couldn’t start VTOP sign-in. Try again.'));
    } finally {
      setStarting(false);
    }
  }

  const snapshot = feed?.snapshot;
  const valid = snapshot?.source === 'VTOP' && typeof snapshot.semester === 'string' &&
    Number.isFinite(Date.parse(snapshot.capturedAt)) && Array.isArray(snapshot.slots) && snapshot.slots.every(validSlot);
  const lastDay = valid ? snapshot.slots.reduce((last, slot) => Math.max(last, slot.dayOfWeek), 5) : 5;
  const day = selectedDay && selectedDay <= lastDay ? selectedDay : defaultTimetableDay(valid ? snapshot.slots : [], lastDay);
  const slots = valid ? vtopDaySessions(snapshot.slots, day) : [];
  const connectionButton = account && !loading && feed?.state !== 'session-expired' && feed?.state !== 'access-denied' && (
    <button type="button" className="academic-button" disabled={starting || feed?.state === 'connecting'} onClick={() => void connect()}>
      {valid && <RefreshCw aria-hidden="true" />}
      {feed?.state === 'connecting' || starting ? 'Connecting…' : valid && feed?.state === 'ready' ? 'Sync now' : 'Connect VTOP'}
    </button>
  );

  return (
    <>
      <div className="academic-toolbar">
        <div className="academic-row"><CalendarDays aria-hidden="true" /><h2 className="academic-subtitle">My VTOP timetable</h2></div>
        {!valid && connectionButton}
        {account && feed?.state === 'session-expired' && <Link to="/login?reauth=timetable" className="academic-button">Sign in to VITSY again</Link>}
        {onClose && <button type="button" className="academic-button academic-secondary" onClick={onClose}>Close private view</button>}
      </div>
      {error && <p className="academic-error" role="alert">{error}</p>}
      {feed?.state === 'connecting' && <p className="academic-feedback" role="status">Finish signing in in the Chrome window opened by Connect VTOP. Your classes will appear here automatically.</p>}
      {loading ? <p className="academic-state" role="status">Checking your VTOP timetable…</p> : valid ? (
        <>
          <TimetableDayPicker selected={day} onSelect={setDay} lastDay={lastDay} />
          <section className="academic-vtop-sessions" aria-labelledby="vtop-day-title">
            <h3 className="sr-only" id="vtop-day-title">{timetableDays[day - 1]}</h3>
            {slots.length ? slots.map((slot) => (
              <article className="academic-vtop-session" key={JSON.stringify([slot.dayOfWeek, slot.startTime, slot.courseCode, slot.slotCode, slot.roomCode, slot.classType])}>
                <p className="academic-vtop-time">{timetableClock(slot.startTime)}–{timetableClock(slot.endTime)}</p>
                <h4>{slot.courseTitle}{slot.classType && <span className="academic-vtop-class-type">{slot.classType}</span>}</h4>
                {(slot.slotCode || slot.courseTitle !== slot.courseCode) && <p className="academic-vtop-meta">
                  {[slot.slotCode, slot.courseTitle !== slot.courseCode ? slot.courseCode : undefined].filter(Boolean).join(' · ')}
                </p>}
                {slot.roomCode && <span className="academic-vtop-room"><MapPin aria-hidden="true" />{slot.roomCode}</span>}
              </article>
            )) : <p className="academic-state">No VTOP classes for this day.</p>}
          </section>
          <footer className="academic-vtop-sync">
            <div>
              <strong>{snapshot.semester}</strong>
              <p role="status">Last synced <time dateTime={snapshot.capturedAt}>{syncedAt.format(new Date(snapshot.capturedAt))} IST</time></p>
              {feed?.state === 'not-connected' && <p>Connect VTOP to enable automatic updates.</p>}
              {(feed?.state === 'unavailable' || feed?.state === 'needs-sign-in' || feed?.state === 'request-failed') && <p role="status">
                {feed.state === 'needs-sign-in' ? 'Reconnect VTOP to refresh these classes.' : 'The latest refresh failed. Showing your last synced classes.'}
              </p>}
            </div>
            {connectionButton}
          </footer>
        </>
      ) : feed?.state !== 'connecting' && (
        <p className="academic-state" role="status">{account ? emptyAccountMessage(feed?.state) :
          'Can’t open this private timetable. Open the link from your VTOP sync again.'}</p>
      )}
    </>
  );
}

function blockedSession(error: unknown): LocalTimetableFeed | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  if (error.status === 401) return { state: 'session-expired', snapshot: null };
  if (error.status === 403) return { state: 'access-denied', snapshot: null };
}

function emptyAccountMessage(state?: LocalTimetableFeed['state']) {
  switch (state) {
    case 'session-expired': return 'Your VITSY session expired. Sign in again to continue to your timetable.';
    case 'access-denied': return 'This VITSY account does not have access to this timetable connection.';
    case 'request-failed': return 'VITSY couldn’t check your timetable connection. Try again.';
    case 'needs-sign-in': return 'VTOP needs a new sign-in. Connect again with your own VTOP student account.';
    case 'unavailable': return 'The last VTOP connection didn’t finish. Try Connect VTOP again.';
    default: return 'Connect your VTOP account to load your classes, times, and rooms.';
  }
}
