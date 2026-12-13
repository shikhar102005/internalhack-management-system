import { useSyncExternalStore } from 'react';
import { ApiRequestError, apiRequest, getStoredSession, type VtopConnectResponse } from './api.ts';
import { vtopPortalContinuationMessage, vtopRetryMessage, vtopVerificationMessage } from '../../../shared/vtop-feedback.ts';

export interface VtopSyncToastData {
  title: string;
  message: string;
  actionTo?: string;
  actionLabel?: string;
}

export interface VtopSyncState {
  busy: boolean;
  activeTask: 'connect' | 'events' | 'timetable' | null;
  challenge: VtopChallenge | null;
  error: string;
  notice: string;
  toast: VtopSyncToastData | null;
  statusVersion: number;
}

interface VtopLogin {
  username: string;
  portal: VtopConnectResponse['portal'];
}

interface VtopChallenge extends VtopLogin {
  id: string;
  ownerId: string;
  image: string | null;
}

let state: VtopSyncState = {
  busy: false,
  activeTask: null,
  challenge: null,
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
  return error instanceof ApiRequestError && (error.status < 500 || error.message === vtopVerificationMessage) ? error.message : vtopRetryMessage;
}

export function dismissVtopSyncToast() {
  setState({ toast: null });
}

export function clearVtopSyncFeedback() {
  setState({ error: '', notice: '' });
}

export function resetVtopSyncChallenge() {
  setState({ challenge: null });
}

export async function runVtopConnect(payload: (VtopLogin & {
  password: string;
  saveCredentials: boolean;
}) | { challengeId: string; captcha: string }): Promise<{ ok: boolean; captchaRequired: boolean; needsPortalSignIn?: boolean }> {
  const ownerId = getStoredSession()?.user.id;
  if (state.busy || !ownerId) return { ok: false, captchaRequired: false };
  const answering = 'challengeId' in payload;
  const login = answering ? state.challenge : payload;
  if (!login || (answering && (state.challenge?.id !== payload.challengeId || state.challenge.ownerId !== ownerId))) {
    return { ok: false, captchaRequired: false };
  }
  setState({ busy: true, activeTask: 'connect', error: '', notice: '', toast: null });

  try {
    const res = await apiRequest<VtopConnectResponse>('/api/v1/integration/vtop/connect', {
      method: 'POST',
      signal: AbortSignal.timeout(75_000),
      body: JSON.stringify(answering ? { challengeId: payload.challengeId, captcha: payload.captcha.trim() } :
        { ...payload, username: payload.username.trim() }),
    });

    if (res.status === 'CAPTCHA_REQUIRED') {
      if (!res.challengeId) throw new Error('Missing VTOP challenge reference');
      setState({
        busy: false,
        activeTask: null,
        challenge: {
          id: res.challengeId, ownerId, image: res.captchaDataUrl ?? null,
          username: res.username ?? login.username, portal: res.portal ?? login.portal,
        },
        notice: res.message || 'Enter the verification code shown to finish connecting to VTOP.',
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

    if (res.status !== 'CONNECTED') throw new Error('Unexpected VTOP connection status');
    const error = syncIssues(res.message);
    setState({
      busy: false,
      activeTask: null,
      challenge: null,
      error,
      toast: error ? { title: 'VTOP Sync Incomplete', message: error, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account' } : null,
      statusVersion: state.statusVersion + 1,
    });
    return { ok: true, captchaRequired: false };
  } catch (err: unknown) {
    const message = vtopSyncFailure(err);
    const needsPortalSignIn = message === vtopVerificationMessage || message === vtopPortalContinuationMessage;
    setState({
      busy: false,
      activeTask: null,
      ...(answering ? { challenge: null } : {}),
      error: message,
      toast: {
        title: needsPortalSignIn ? 'Continue VTOP sign-in' : 'VTOP Sync Failed', message, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account',
      },
    });
    return { ok: false, captchaRequired: false, needsPortalSignIn };
  }
}

export async function runVtopBackgroundSync(mode: 'events' | 'timetable'): Promise<void> {
  const ownerId = getStoredSession()?.user.id;
  if (state.busy || !ownerId || state.challenge?.ownerId === ownerId) return;
  setState({ busy: true, activeTask: mode, error: '', notice: '', toast: null });

  try {
    const res = await apiRequest<{
      status: string;
      challengeId?: string;
      username?: string;
      portal?: VtopConnectResponse['portal'];
      captchaDataUrl?: string;
      message?: string;
    }>('/api/v1/integration/vtop/sync-events', {
      method: 'POST',
      signal: AbortSignal.timeout(75_000),
      body: JSON.stringify(
        mode === 'timetable'
          ? { syncTimetable: true, syncEvents: false }
          : { syncTimetable: false, syncEvents: true }
      ),
    });

    if (res.status === 'CAPTCHA_REQUIRED') {
      if (!res.challengeId || !res.username || !res.portal) throw new Error('Missing VTOP challenge account');
      const msg = 'VTOP requested a fresh CAPTCHA. Enter it in Alerts & Account to complete sync.';
      setState({
        busy: false,
        activeTask: null,
        challenge: {
          id: res.challengeId, ownerId, image: res.captchaDataUrl ?? null, username: res.username, portal: res.portal,
        },
        notice: msg,
        toast: {
          title: 'VTOP CAPTCHA Required', message: msg, actionTo: '/dashboard/notifications', actionLabel: 'Open Alerts & Account',
        },
      });
      return;
    }

    if (res.status !== 'CONNECTED') throw new Error('Unexpected VTOP sync status');
    const error = syncIssues(res.message);
    setState({
      busy: false,
      activeTask: null,
      challenge: null,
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
