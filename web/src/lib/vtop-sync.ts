import { useSyncExternalStore } from 'react';
import { apiRequest, type VtopConnectResponse } from './api.ts';

export interface VtopSyncToastData {
  id: number;
  kind: 'success' | 'error';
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

let toastSeq = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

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

function showToast(toast: Omit<VtopSyncToastData, 'id'>) {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  toastSeq += 1;
  const nextToast: VtopSyncToastData = { id: toastSeq, ...toast };
  setState({ toast: nextToast });
  if (toast.kind === 'success') {
    dismissTimer = setTimeout(() => {
      if (state.toast?.id === nextToast.id) {
        setState({ toast: null });
      }
    }, 8500);
  }
}

export function dismissVtopSyncToast() {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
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
  setState({ busy: true, activeTask: 'connect', error: '', notice: '' });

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
        notice: res.message,
      });
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/dashboard/notifications')) {
        showToast({
          kind: 'error',
          title: 'VTOP CAPTCHA Required',
          message: 'Open Alerts & Account to enter the CAPTCHA and complete sign-in.',
          actionTo: '/dashboard/notifications',
          actionLabel: 'Open Alerts & Account',
        });
      }
      return { ok: false, captchaRequired: true };
    }

    setState({
      busy: false,
      activeTask: null,
      challengeId: null,
      captchaDataUrl: null,
      notice: res.message,
      statusVersion: state.statusVersion + 1,
    });
    showToast({
      kind: 'success',
      title: 'VTOP Sync Complete',
      message: res.message,
    });
    return { ok: true, captchaRequired: false };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to connect to VTOP portal.';
    setState({
      busy: false,
      activeTask: null,
      ...(payload.challengeId ? { challengeId: null, captchaDataUrl: null } : {}),
      error: message,
    });
    showToast({
      kind: 'error',
      title: 'VTOP Sync Failed',
      message,
      actionTo: '/dashboard/notifications',
      actionLabel: 'Open Alerts & Account',
    });
    return { ok: false, captchaRequired: false };
  }
}

export async function runVtopBackgroundSync(mode: 'events' | 'timetable'): Promise<void> {
  if (state.busy) return;
  setState({ busy: true, activeTask: mode, error: '', notice: '' });

  try {
    const res = await apiRequest<{
      status: string;
      challengeId?: string;
      captchaDataUrl?: string;
      syncedEventsCount: number;
      syncedTimetableSlots?: number | null;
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
      });
      showToast({
        kind: 'error',
        title: 'VTOP CAPTCHA Required',
        message: msg,
        actionTo: '/dashboard/notifications',
        actionLabel: 'Open Alerts & Account',
      });
      return;
    }

    const message =
      res.message ??
      (mode === 'timetable'
        ? `Timetable synced (${res.syncedTimetableSlots ?? 0} class slots).`
        : `Synced ${res.syncedEventsCount} live event(s) from VTOP.`);

    setState({
      busy: false,
      activeTask: null,
      notice: message,
      statusVersion: state.statusVersion + 1,
    });
    showToast({
      kind: 'success',
      title: mode === 'timetable' ? 'Timetable Sync Complete' : 'Events Sync Complete',
      message,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : mode === 'timetable'
          ? 'Failed to sync VTOP timetable.'
          : 'Failed to sync VTOP events.';
    setState({
      busy: false,
      activeTask: null,
      error: message,
    });
    showToast({
      kind: 'error',
      title: mode === 'timetable' ? 'Timetable Sync Failed' : 'Events Sync Failed',
      message,
      actionTo: '/dashboard/notifications',
      actionLabel: 'Open Alerts & Account',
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
