import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Bell, Flag, ShieldCheck } from 'lucide-react';
import { isPortalLog } from '../../../shared/notification-events.ts';
import { DashboardPage, DashboardPages, DashboardTabs } from '../components/DashboardPage.tsx';
import { VtopConnectPanel } from '../components/VtopConnectPanel.tsx';
import { usePageLog } from '../components/PageLog.tsx';
import {
  apiRequest,
  ApiRequestError,
  getStoredSession,
  hasTimetableReauthIntent,
  saveStoredSession,
  updateTimetableReauthIntent,
  type NotificationRecord,
  type StoredSession,
} from '../lib/api.ts';

const tabs = [{ id: 'alerts', label: 'Alerts' }, { id: 'account', label: 'Account' }] as const;
function lostFoundAlertLink(alert: NotificationRecord) {
  if (alert.eventType !== 'LOST_FOUND_MATCH' && alert.eventType !== 'LOST_FOUND_CONTACT') return null;
  const params = new URLSearchParams();
  if (alert.payload?.matchId) params.set('match', alert.payload.matchId);
  else if (alert.payload?.itemId) params.set('report', alert.payload.itemId);
  return '/dashboard/utilities' + (params.size ? '?' + params : '');
}

function readOAuthCallbackParams() {
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const queryParams = new URLSearchParams(window.location.search);
  return {
    oauthError:
      hashParams.get('error_description') ??
      hashParams.get('error') ??
      queryParams.get('error_description') ??
      queryParams.get('error'),
    accessToken: hashParams.get('access_token'),
    refreshToken: hashParams.get('refresh_token') ?? '',
    returnToTimetable: hasTimetableReauthIntent(),
  };
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<StoredSession | null>(() => getStoredSession());
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signedInWithGoogle, setSignedInWithGoogle] = useState(false);
  const log = usePageLog();
  const [tab, setTab] = useState<typeof tabs[number]['id']>('alerts');

  const [callback] = useState(readOAuthCallbackParams);
  const exchangePromiseRef = useRef<Promise<{
    user: StoredSession['user'];
    session: { accessToken: string; refreshToken: string };
  }> | null>(null);

  const [exchangingOAuth, setExchangingOAuth] = useState<boolean>(() =>
    Boolean(callback.accessToken || callback.oauthError)
  );

  async function loadNotifications() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<{ notifications: NotificationRecord[] }>('/api/v1/notifications');
      setNotifications(res.notifications);
    } catch {
      log({ text: 'Unable to load notifications.', error: true });
    }
  }

  useEffect(() => {
    let active = true;
    const { oauthError, accessToken, refreshToken, returnToTimetable } = callback;

    if (oauthError) {
      window.history.replaceState(null, '', window.location.pathname);
      queueMicrotask(() => {
        if (!active) return;
        updateTimetableReauthIntent(false);
        setSignInError('Google sign-in was cancelled or rejected. Use a VIT account to try again.');
        log({ text: 'Google sign-in was cancelled or rejected.', error: true, key: 'oauth-failed' });
        setExchangingOAuth(false);
      });
    } else if (accessToken) {
      window.history.replaceState(null, '', window.location.pathname);
      if (!exchangePromiseRef.current) {
        exchangePromiseRef.current = apiRequest<{
          user: StoredSession['user'];
          session: { accessToken: string; refreshToken: string };
        }>('/api/v1/auth/session', {
          method: 'POST',
          token: '',
          signal: AbortSignal.timeout?.(20_000),
          body: JSON.stringify({ accessToken, refreshToken }),
        });
      }
      exchangePromiseRef.current
        .then((res) => {
          if (!active) return;
          const next: StoredSession = {
            accessToken: res.session.accessToken,
            refreshToken: res.session.refreshToken,
            user: res.user,
          };
          saveStoredSession(next);
          setSession(next);
          setSignedInWithGoogle(true);
          if (returnToTimetable) {
            updateTimetableReauthIntent(false);
            void navigate('/dashboard/academics?view=timetable', { replace: true });
          }
        })
        .catch((error: unknown) => {
          if (!active) return;
          updateTimetableReauthIntent(false);
          saveStoredSession(null);
          setSession(null);
          const message = error instanceof ApiRequestError && error.status === 403
            ? error.message
            : 'Google sign-in could not finish. Return to sign in and try again.';
          setSignInError(message);
          log({ text: message, error: true, key: 'oauth-failed' });
        })
        .finally(() => {
          if (active) setExchangingOAuth(false);
        });
    } else {
      queueMicrotask(() => {
        if (active) setExchangingOAuth(false);
      });
    }

    return () => {
      active = false;
    };
  }, [callback, navigate, log]);

  useEffect(() => {
    if (signedInWithGoogle && session) log({ text: 'Signed in with Google.', key: 'google-sign-in' });
  }, [signedInWithGoogle, session, log]);

  useEffect(() => {
    if (!session) return;
    let request: AbortController | undefined;
    function refresh() {
      if (document.visibilityState === 'hidden') return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      void apiRequest<{ notifications: NotificationRecord[] }>('/api/v1/notifications', { signal })
        .then((res) => {
          if (!signal.aborted) setNotifications(res.notifications);
        })
        .catch(() => {
          if (!signal.aborted) log({ text: 'Unable to load notifications.', error: true, key: 'notification-load-failed' });
        });
    }
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [session, log]);

  useEffect(() => {
    for (const alert of notifications.filter(isPortalLog).slice(0, 20).reverse()) {
      log({
        text: alert.title + (alert.body ? ' · ' + alert.body : ''),
        error: alert.eventType === 'NS_AUTOFILL_FAILED' || alert.eventType === 'NS_AUTOFILL_UNCONFIRMED',
        timestamp: alert.createdAt,
        key: 'portal-notification:' + alert.id,
      });
    }
  }, [notifications, log]);

  async function handleMarkRead(id: string) {
    try {
      await apiRequest(`/api/v1/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isRead: true }),
      });
      await loadNotifications();
    } catch {
      log({ text: 'Failed to update notification.', error: true });
    }
  }

  if (!session && !exchangingOAuth && !signInError) {
    return <Navigate to="/login" replace />;
  }

  if (!session) {
    return (
      <DashboardPage title="Alerts & Account" icon={Bell} color="pink">
        <div className="dash-panel">
          <div className="dash-card">
            {signInError ? (
              <div className="space-y-3">
                <p role="alert">{signInError}</p>
                <button
                  type="button"
                  onClick={() => navigate('/login', { replace: true })}
                  className="dash-button"
                >
                  Back to Sign In
                </button>
              </div>
            ) : (
              <p>Completing Google Sign-In…</p>
            )}
          </div>
        </div>
      </DashboardPage>
    );
  }

  const alerts = notifications.filter((alert) => !isPortalLog(alert));

  return (
    <DashboardPage title="Alerts & Account" icon={Bell} color="pink">
      <DashboardTabs tabs={tabs} selected={tab} onSelect={setTab} label="Alerts and account sections" />
      <div className="dash-panel">
        {session && <VtopConnectPanel key={session.user.id} onSynced={() => void loadNotifications()} />}
        {tab === 'alerts' ? (
          <DashboardPages
            items={alerts}
            label="Alert"
            limit={2}
            empty={session ? 'No notifications yet.' : 'Sign in to see your notifications.'}
            renderItem={(alert) => {
              const reportLink = lostFoundAlertLink(alert);
              const isMatch = alert.eventType === 'LOST_FOUND_MATCH';
              const label = isMatch ? 'Possible match' : 'Message from a student';
              return (
                <article key={alert.id} className="dash-card">
                  <div className="dash-row dash-between">
                    <span className={`dash-chip${alert.tier === 1 ? ' dash-chip-warn' : ''}`}>
                      {reportLink ? label : alert.tier === 1 ? 'Tier 1 · Personal' : 'Tier 2 · Module'}
                    </span>
                    {reportLink && !alert.isRead
                      ? <span className="dash-row dash-meta"><Flag size={14} aria-hidden="true" />Unread</span>
                      : <span className="dash-meta capitalize">{alert.module.toLowerCase()}</span>}
                  </div>
                  <h2>{alert.title}</h2>
                  <p className="dash-notification-body">{alert.body}</p>
                  {(reportLink || (!alert.isRead && session)) && <div className="dash-row">
                    {reportLink && <Link to={reportLink} className="dash-button">{isMatch ? 'Review match' : 'Open Lost & Found report'}</Link>}
                    {!alert.isRead && session && (
                      <button type="button" className="dash-button justify-self-start" onClick={() => void handleMarkRead(alert.id)}>
                        Mark read
                      </button>
                    )}
                  </div>}
                </article>
              );
            }}
          />
        ) : session ? (
          <section className="dash-card">
            <div className="dash-row"><ShieldCheck aria-hidden="true" /><h2>Signed-in account</h2></div>
            <p><strong>{session.user.fullName}</strong> · {session.user.vitEmail}</p>
            <p className="dash-meta">{session.user.role}{session.user.regNo ? ' · ' + session.user.regNo : ''}</p>
            <button
              type="button"
              className="dash-button justify-self-start"
              onClick={() => {
                saveStoredSession(null);
                setSession(null);
                setNotifications([]);
                navigate('/login', { replace: true });
              }}
            >
              Sign Out
            </button>
          </section>
        ) : null}
      </div>
    </DashboardPage>
  );
}
