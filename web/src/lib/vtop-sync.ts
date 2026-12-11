import { useSyncExternalStore } from 'react';
import { ApiRequestError, apiRequest, type VtopConnectResponse } from './api.ts';
import { vtopRetryMessage } from '../../../shared/vtop-feedback.ts';

export interface VtopSyncToastData {
  title: string;
  message: string;
  actionTo?: string;
  actionLabel?: string;
}

export interface VtopSyncState {
  busy: boolean;
  activeTask: 'connect' | 'events' | 'timetable' | null;
  challengeId: string | null;
  captchaDataUrl: string | null;
  error: string;
  notice: string;
  toast: VtopSyncToastData | null;
  statusVersion: number;
}

let state: VtopSyncState = {
  busy: false,
  activeTask: null,
  challengeId: null,
  captchaDataUrl: null,
  error: '',
  notice: '',
  toast: null,
  statusVersion: 0,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<VtopSyncState>) {
  state = { ...state, ...patch };
  emit();
}

function syncIssues(message?: string): string {
  return message?.match(/(?:Events|Timetable) could not be refreshed\./g)?.join(' ') ?? '';
}

function vtopSyncFailure(error: unknown): string {
  return error instanceof ApiRequestError && error.status < 500 ? error.message : vtopRetryMessage;
}

export function dismissVtopSyncToast() {
  setState({ toast: null });
}

export function clearVtopSyncFeedback() {
  setState({ error: '', notice: '' });
}

export function resetVtopSyncChallenge() {
  setState({ challengeId: null, captchaDataUrl: null });
}

export async function runVtopConnect(payload: {
  username: string;
  password: string;
  saveCredentials: boolean;
  portal: 'VTOP' | 'EVENTS_PORTAL';
  challengeId?: string | null;
  captcha?: string;
}): Promise<{ ok: boolean; captchaRequired: boolean }> {
  if (state.busy) return { ok: false, captchaRequired: false };
  setState({ busy: true, activeTask: 'connect', error: '', notice: '', toast: null });

  try {
    const res = await apiRequest<VtopConnectResponse>('/api/v1/integration/vtop/connect', {
      method: 'POST',
      body: JSON.stringify({
        username: payload.username.trim(),
        password: payload.password,
        saveCredentials: payload.saveCredentials,
        portal: payload.portal,
        ...(payload.challengeId ? { challengeId: payload.challengeId, captcha: (payload.captcha ?? '').trim() } : {}),
      }),
    });

    if (res.status === 'CAPTCHA_REQUIRED') {
      setState({
        busy: false,
        activeTask: null,
        challengeId: res.challengeId ?? null,
        captchaDataUrl: res.captchaDataUrl ?? null,
        notice: 'Enter the verification code shown to finish connecting to VTOP.',
      });
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/dashboard/notifications')) {
        setState({ toast: {
          title: 'VTOP CAPTCHA Required',
          message: 'Open Alerts & Account to enter the CAPTCHA and complete sign-in.',
          actionTo: '/dashboard/notifications',
          actionLabel: 'Open Alerts & Account',
        } });
      }
      return { ok: false, captchaRequired: true };
    }

    const error = syncIssues(res.message);
    setState({
      busy: false,
      activeTask: null,
      challengeId: null,
      captchaDataUrl: null,
      error,
      toast: error ? { title: 'VTOP Sync Incomplete', message: error, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account' } : null,
      statusVersion: state.statusVersion + 1,
    });
    return { ok: true, captchaRequired: false };
  } catch (err: unknown) {
    const message = vtopSyncFailure(err);
    setState({
      busy: false,
      activeTask: null,
      ...(payload.challengeId ? { challengeId: null, captchaDataUrl: null } : {}),
      error: message,
      toast: {
        title: 'VTOP Sync Failed', message, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account',
      },
    });
    return { ok: false, captchaRequired: false };
  }
}

export async function runVtopBackgroundSync(mode: 'events' | 'timetable'): Promise<void> {
  if (state.busy) return;
  setState({ busy: true, activeTask: mode, error: '', notice: '', toast: null });

  try {
    const res = await apiRequest<{
      status: string;
      challengeId?: string;
      captchaDataUrl?: string;
      message?: string;
    }>('/api/v1/integration/vtop/sync-events', {
      method: 'POST',
      body: JSON.stringify(
        mode === 'timetable'
          ? { syncTimetable: true, syncEvents: false }
          : { syncTimetable: false, syncEvents: true }
      ),
    });

    if (res.status === 'CAPTCHA_REQUIRED') {
      const msg = 'VTOP requested a fresh CAPTCHA. Enter it in Alerts & Account to complete sync.';
      setState({
        busy: false,
        activeTask: null,
        challengeId: res.challengeId ?? null,
        captchaDataUrl: res.captchaDataUrl ?? null,
        notice: msg,
        toast: {
          title: 'VTOP CAPTCHA Required', message: msg, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account',
        },
      });
      return;
    }

    const error = syncIssues(res.message);
    setState({
      busy: false,
      activeTask: null,
      challengeId: null,
      captchaDataUrl: null,
      error,
      toast: error ? { title: 'VTOP Sync Incomplete', message: error, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account' } : null,
      statusVersion: state.statusVersion + 1,
    });
  } catch (err: unknown) {
    const message = vtopSyncFailure(err);
    setState({
      busy: false,
      activeTask: null,
      error: message,
      toast: {
        title: mode === 'timetable' ? 'Timetable Sync Failed' : 'Events Sync Failed',
        message, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account',
      },
    });
  }
}

export function useVtopSyncState(): VtopSyncState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state
  );
}
