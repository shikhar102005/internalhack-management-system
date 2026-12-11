import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ClipboardList, X } from 'lucide-react';
import { getStoredSession } from '../lib/api.ts';
import './page-log.css';

type LogInput = { text: string; error?: boolean; key?: string; timestamp?: string };
type LogEntry = LogInput & { id: string; timestamp: string };
type LogState = { entries: LogEntry[]; lastRead?: string };
const PageLogScope = createContext('');
const empty: LogState = { entries: [] };
const fallback = new Map<string, string>();
const listeners = new Set<() => void>();
const maxEntries = 40;
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function subscribeToAccount(listener: () => void) {
  window.addEventListener('vit-auth-changed', listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener('vit-auth-changed', listener);
    window.removeEventListener('storage', listener);
  };
}

function readScope(scope: string) {
  if (!scope) return '';
  const inMemory = fallback.get(scope);
  if (inMemory !== undefined) return inMemory;
  try {
    return sessionStorage.getItem(scope) ?? '';
  } catch {
    return '';
  }
}

function parseLog(raw: string): LogState {
  if (!raw) return empty;
  try {
    const value = JSON.parse(raw) as LogState | null;
    if (!Array.isArray(value?.entries)) return empty;
    const entries = value.entries.filter(entry => entry && typeof entry.id === 'string' &&
      typeof entry.text === 'string' && typeof entry.timestamp === 'string' && Number.isFinite(Date.parse(entry.timestamp)));
    return { entries, lastRead: typeof value.lastRead === 'string' ? value.lastRead : undefined };
  } catch {
    return empty;
  }
}

function saveLog(scope: string, state: LogState) {
  const serialized = JSON.stringify(state);
  try {
    sessionStorage.setItem(scope, serialized);
    fallback.delete(scope);
  } catch {
    fallback.set(scope, serialized);
  }
  listeners.forEach((listener) => listener());
}

export function PageLogProvider({ page, children }: { page: string; children: ReactNode }) {
  const account = useSyncExternalStore(subscribeToAccount, () => getStoredSession()?.user.id ?? '', () => '');
  return <PageLogScope.Provider value={`vitsy-page-log:${account || 'guest'}:${page}`}>{children}</PageLogScope.Provider>;
}

export function usePageLog() {
  const scope = useContext(PageLogScope);
  return useCallback(({ text, error, key, timestamp }: LogInput) => {
    if (!scope || typeof text !== 'string' || !text.trim()) return;
    const clean = /\b(?:prisma\.|at [\w.]+ \(|postgres(?:ql)?:\/\/|access_token=|refresh_token=)/i.test(text)
      ? 'The request failed. Try again.'
      : text.split(/\r?\n/)[0].trim().slice(0, 300);
    if (!clean) return;
    const state = parseLog(readScope(scope));
    if (key && state.entries.find((entry) => entry.key === key)?.text === clean) return;
    const date = timestamp ? new Date(timestamp) : new Date();
    const entry = { id: window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, text: clean, error, key,
      timestamp: Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString() };
    saveLog(scope, { ...state, entries: [entry, ...state.entries].slice(0, maxEntries) });
  }, [scope]);
}

export function PageLogButton({ className = '', history }: { className?: string; history?: ReactNode }) {
  const scope = useContext(PageLogScope);
  return <PageLogControl key={scope} scope={scope} className={className} history={history} />;
}

function PageLogControl({ scope, className, history }: { scope: string; className: string; history?: ReactNode }) {
  const raw = useSyncExternalStore(subscribe, () => readScope(scope), () => '');
  const state = useMemo(() => parseLog(raw), [raw]);
  const latest = state.entries[0]?.id;
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const unread = !open && Boolean(latest && state.lastRead !== latest);
  const unreadId = useId();

  useLayoutEffect(() => {
    if (!open || !dialog.current) return;
    if (typeof dialog.current.showModal === 'function') dialog.current.showModal();
    else dialog.current.setAttribute('open', '');
  }, [open]);

  function markRead() {
    const current = parseLog(readScope(scope));
    const latest = current.entries[0]?.id;
    if (latest && current.lastRead !== latest) saveLog(scope, { ...current, lastRead: latest });
  }

  function close() {
    markRead();
    if (typeof dialog.current?.close === 'function') dialog.current.close();
    setOpen(false);
    trigger.current?.focus();
  }

  const activity = state.entries.length ? <ol>
    {state.entries.map((entry) => (
      <li key={entry.id} className={entry.error ? 'page-log-error' : undefined}>
        <p>{entry.text}</p>
        <time dateTime={entry.timestamp}>{dateTime.format(new Date(entry.timestamp))} IST</time>
      </li>
    ))}
  </ol> : <p className="page-log-empty">No activity recorded on this page yet.</p>;

  return <>
    <button ref={trigger} type="button" className={`page-log-button ${className}`} aria-haspopup="dialog"
      aria-describedby={unread ? unreadId : undefined} onClick={() => {
      markRead();
      setOpen(true);
    }}>
      <ClipboardList aria-hidden="true" /> Log
      {unread && <span className="page-log-dot" aria-hidden="true" />}
    </button>
    <span className="sr-only" id={unreadId} role="status">{unread ? 'New log entries' : ''}</span>
    {open && <dialog ref={dialog} className="page-log-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <header>
        <h2 id={titleId}>Page log</h2>
        <button type="button" className="page-log-button" aria-label="Close log" autoFocus onClick={close}>
          <X aria-hidden="true" />
        </button>
      </header>
      {history ? <>
        {history}
        {!!state.entries.length && <details className="page-log-activity"><summary>Activity messages</summary>{activity}</details>}
      </> : activity}
    </dialog>}
  </>;
}
