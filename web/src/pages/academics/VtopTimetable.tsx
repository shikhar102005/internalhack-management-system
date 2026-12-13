import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, MapPin } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiRequestError, apiRequest, vtopFeedsEndpoint } from '../../lib/api.ts';
import { usePageLog } from '../../components/PageLog.tsx';
import { messageFrom } from './data.ts';
import { defaultTimetableDay, TimetableDayPicker, timetableDays } from './TimetableDayPicker.tsx';
import { timetableClock, validVtopSlot, vtopDaySessions, type VtopDaySlot } from './vtop-day.ts';

const endpoint = '/__vitsy/vtop-timetable';
const keyPattern = /^[a-f0-9]{64}$/;

export interface LocalTimetableFeed {
  state: 'ready' | 'needs-sign-in' | 'unavailable' | 'not-connected' | 'connecting' | 'session-expired' | 'access-denied' | 'request-failed';
  imported?: boolean;
  snapshot: {
    source: 'VTOP';
    capturedAt: string;
    semester: string;
    semesterId?: string;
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
  const allowPrivateStorage = accountId !== 'guest';
  const fromLink = allowPrivateStorage && local && key && keyPattern.test(key) ? key : null;
  const attachKey = allowPrivateStorage && fragment.get('attach') === '1' ? fromLink : null;
  const accessKey = allowPrivateStorage && local ? fromLink ?? sessionStorage.getItem(storageKey) : null;
  const finishAttachment = useCallback(() => {
    void navigate({ pathname, search }, { replace: true });
  }, [navigate, pathname, search]);

  useEffect(() => {
    if (!fromLink || attachKey || !allowPrivateStorage) return;
    sessionStorage.setItem(storageKey, fromLink);
    finishAttachment();
  }, [allowPrivateStorage, attachKey, fromLink, finishAttachment, storageKey]);

  function forget() {
    sessionStorage.removeItem(storageKey);
    void navigate({ pathname, search }, { replace: true });
  }

  return { accessKey, attachKey, finishAttachment, forget, local };
}

export function AttachVtopTimetable({ credential, privateKey, onFinish }: { credential: string; privateKey: string; onFinish: () => void }) {
  const [busy, setBusy] = useState(false);
  const log = usePageLog();
  async function attach() {
    setBusy(true);
    try {
      await apiRequest(endpoint, {
        method: 'POST', token: credential, renewSession: true, headers: { 'X-VITSY-Timetable-Link': privateKey },
      });
      log({ text: 'VTOP timetable linked.' });
      onFinish();
    } catch (failure) {
      log({ text: messageFrom(failure, 'Couldn’t link this timetable.'), error: true });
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
  </section>;
}

export function VtopTimetable({ credential, account = false, local = false, onClose }: { credential: string; account?: boolean; local?: boolean; onClose?: () => void }) {
  const log = usePageLog();
  const [selectedDay, setDay] = useState<number>();
  const [feedState, setFeedState] = useState<{ key: string; feed: LocalTimetableFeed }>();
  const [localState, setLocalState] = useState<{ key: string; feed: LocalTimetableFeed }>();
  const localCapture = useRef<AbortController | null>(null);
  const [localWorking, setLocalWorking] = useState(false);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');
  const requestKey = `${account ? 'account' : 'local'}:${credential}`;
  const matched = credential && feedState?.key === requestKey ? feedState.feed : undefined;
  const canConnectLocally = account && local;
  const localFeed = canConnectLocally && localState?.key === requestKey ? localState.feed : undefined;
  const useLocal = Boolean(localFeed?.snapshot &&
    (!matched?.snapshot || localFeed.snapshot.capturedAt > matched.snapshot.capturedAt));
  const feed = useLocal ? localFeed : matched;
  const loading = Boolean(credential) && !feed;

  useEffect(() => {
    if (!canConnectLocally || !credential) return;
    const controller = new AbortController();
    let pending = false;
    async function readLocal() {
      if (pending || localCapture.current) return;
      pending = true;
      try {
        const result = await apiRequest<LocalTimetableFeed>(window.location.origin + endpoint, {
          token: credential, renewSession: true, signal: controller.signal,
        });
        if (!controller.signal.aborted) setLocalState({ key: requestKey, feed: result });
      } catch {
        // Hosted or proxied development pages can use the account feed on their own.
      } finally {
        pending = false;
      }
    }
    void readLocal();
    window.addEventListener('focus', readLocal);
    return () => {
      controller.abort();
      localCapture.current?.abort();
      window.removeEventListener('focus', readLocal);
    };
  }, [canConnectLocally, credential, requestKey]);

  async function connectLocally() {
    if (!canConnectLocally || localCapture.current) return;
    const controller = new AbortController();
    localCapture.current = controller;
    setLocalWorking(true);
    setLocalError('');
    setLocalNotice('');
    try {
      const result = await apiRequest<LocalTimetableFeed>(window.location.origin + endpoint, {
        token: credential,
        renewSession: true,
        method: 'POST',
        headers: { Prefer: 'wait' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16 * 60_000)]),
      });
      if (controller.signal.aborted) return;
      setLocalState({ key: requestKey, feed: result });
      if (result.state !== 'ready' || !result.snapshot) {
        setLocalError(emptyAccountMessage(result.state));
        return;
      }
      const { semester, semesterId, slots } = result.snapshot;
      try {
        await apiRequest('/api/v1/integration/vtop/timetable/import', {
          token: credential, renewSession: true, method: 'POST',
          body: JSON.stringify({
            semester, semesterId, slots: slots.map(slot => ({
              courseCode: slot.courseCode, courseTitle: slot.courseTitle, dayOfWeek: slot.dayOfWeek,
              startTime: slot.startTime, endTime: slot.endTime,
              slotCode: slot.slotCode ?? '', roomCode: slot.roomCode ?? '', classType: slot.classType ?? '',
            })),
          }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!controller.signal.aborted) setLocalNotice('Timetable saved to your VITSY account.');
      } catch {
        if (!controller.signal.aborted) setLocalError('The timetable is available on this computer. VITSY could not save a copy to your account.');
      }
    } catch (error) {
      if (!controller.signal.aborted) setLocalError(messageFrom(error, 'The local VTOP connector could not finish.'));
    } finally {
      if (localCapture.current === controller) {
        localCapture.current = null;
        setLocalWorking(false);
      }
    }
  }

  useEffect(() => {
    if (!credential) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function check() {
      if (pending) return;
      pending = true;
      try {
        const options = { token: credential, renewSession: account, cache: 'no-store', signal } as const;
        const next: LocalTimetableFeed = account
          ? (await apiRequest<{ timetable: LocalTimetableFeed }>(vtopFeedsEndpoint, options)).timetable
          : await apiRequest<LocalTimetableFeed>(endpoint, options);
        if (!signal.aborted) {
          setFeedState({ key: requestKey, feed: next });
        }
      } catch (failure) {
        if (!signal.aborted) {
          const blocked = account ? blockedSession(failure) : undefined;
          setFeedState((current) => ({
            key: requestKey,
            feed: blocked ?? {
              state: 'request-failed',
              snapshot: current?.key === requestKey ? current.feed.snapshot ?? null : null,
            },
          }));
        }
      } finally {
        pending = false;
      }
    }
    void check();
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      window.removeEventListener('focus', check);
    };
  }, [account, credential, requestKey]);

  const snapshot = feed?.snapshot;
  const valid = snapshot?.source === 'VTOP' && typeof snapshot.semester === 'string' &&
    Number.isFinite(Date.parse(snapshot.capturedAt)) && Array.isArray(snapshot.slots) && snapshot.slots.every(validVtopSlot);
  const capturedAt = valid ? snapshot.capturedAt : undefined;
  const state = feed?.state;
  useEffect(() => {
    if (capturedAt) log({ text: 'VTOP timetable last synced.', timestamp: capturedAt, key: 'vtop-timetable:' + capturedAt });
    if (state === 'needs-sign-in' || state === 'unavailable' || state === 'request-failed') {
      log({ text: emptyAccountMessage(state), error: true, key: 'vtop-timetable-state' });
    }
  }, [capturedAt, state, log]);
  const lastDay = valid ? snapshot.slots.reduce((last, slot) => Math.max(last, slot.dayOfWeek), 5) : 5;
  const day = selectedDay && selectedDay <= lastDay ? selectedDay : defaultTimetableDay(valid ? snapshot.slots : [], lastDay);
  const slots = valid ? vtopDaySessions(snapshot.slots, day) : [];
  const connectionButton = account && !loading && feed?.state !== 'session-expired' && feed?.state !== 'access-denied' && (
    <div className="academic-row">
      {canConnectLocally && <button type="button" className="academic-button" disabled={localWorking} onClick={() => void connectLocally()}>
        {localWorking ? 'Waiting for VTOP…' : valid ? 'Refresh in Chrome' : 'Connect in Chrome'}
      </button>}
      <Link className="academic-button" to="/dashboard/notifications">
        {valid ? 'Sync in Alerts & Account' : 'Connect VTOP in Alerts & Account'}
      </Link>
    </div>
  );

  return (
    <>
      <div className="academic-toolbar">
        <div className="academic-row"><CalendarDays aria-hidden="true" /><h2 className="academic-subtitle">My VTOP timetable</h2></div>
        {!valid && connectionButton}
        {account && feed?.state === 'session-expired' && <Link to="/login?reauth=timetable" className="academic-button">Sign in to VITSY again</Link>}
        {onClose && <button type="button" className="academic-button academic-secondary" onClick={onClose}>Close private view</button>}
      </div>
      {(localWorking || localFeed?.state === 'connecting') && <p className="academic-feedback" role="status">Finish signing in to VTOP in the Chrome window opened by VITSY.</p>}
      {localError && <p className="academic-feedback" role="alert">{localError}</p>}
      {localNotice && <p className="academic-feedback" role="status">{localNotice}</p>}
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
            <strong>{snapshot.semester}{feed?.imported ? ' · Imported' : ''}</strong>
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
