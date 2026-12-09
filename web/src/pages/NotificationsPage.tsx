import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Bell, KeyRound, ShieldCheck } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs } from '../components/DashboardPage.tsx';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  TIMETABLE_REAUTH_KEY,
  type NotificationRecord,
  type StoredSession,
} from '../lib/api.ts';
import { isDashboardPreview } from '../lib/dashboard-preview.ts';

const tabs = [{ id: 'alerts', label: 'Alerts' }, { id: 'account', label: 'Account' }] as const;
const previewAlerts = [
  { id: 'preview-alert-1', title: 'Possible match for your notebook', body: 'A found item was reported near the Central Library. Review it in Lost & Found.', tier: 1, module: 'UTILITIES', isRead: false },
  { id: 'preview-alert-2', title: 'Campus Innovation Showcase', body: 'Upcoming student projects and live demos at PRP Auditorium.', tier: 2, module: 'EVENTS', isRead: false },
];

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
    returnToTimetable: sessionStorage.getItem(TIMETABLE_REAUTH_KEY) === '1',
  };
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<StoredSession | null>(() => getStoredSession());
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications');
    }
  }

  useEffect(() => {
    let active = true;
    const { oauthError, accessToken, refreshToken, returnToTimetable } = callback;

    if (oauthError) {
      window.history.replaceState(null, '', window.location.pathname);
      queueMicrotask(() => {
        if (!active) return;
        sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
        setError(oauthError);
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
          setNotice(`Signed in with Google as ${res.user.fullName}.`);
          if (returnToTimetable) {
            sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
            void navigate('/dashboard/academics?view=timetable', { replace: true });
          }
        })
        .catch((err: unknown) => {
          if (!active) return;
          sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
          saveStoredSession(null);
          setSession(null);
          setError(err instanceof Error ? err.message : 'Google sign-in rejected');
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
  }, [callback, navigate]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    apiRequest<{ notifications: NotificationRecord[] }>('/api/v1/notifications')
      .then((res) => {
        if (active) setNotifications(res.notifications);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load notifications');
      });
    return () => {
      active = false;
    };
  }, [session]);

  async function handleMarkRead(id: string) {
    try {
      await apiRequest(`/api/v1/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isRead: true }),
      });
      await loadNotifications();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update notification');
    }
  }

  const preview = isDashboardPreview();

  if (!session && !exchangingOAuth && !error && !preview) {
    return <Navigate to="/login" replace />;
  }

  if (!session && !preview) {
    return (
      <DashboardPage title="Alerts & Account" icon={Bell} color="pink">
        <div className="dash-panel">
          <div className="dash-card">
            {error ? (
              <div className="space-y-3">
                <p role="alert" className="dash-feedback dash-error">{error}</p>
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

  const alerts = preview && !session ? previewAlerts : notifications;

  return (
    <DashboardPage title="Alerts & Account" icon={Bell} color="pink">
      <DashboardTabs tabs={tabs} selected={tab} onSelect={setTab} label="Alerts and account sections" />
      <div className="dash-panel">
        {error && <p className="dash-feedback dash-error" role="alert">{error}</p>}
        {notice && <p className="dash-feedback" role="status">{notice}</p>}
        {session && (
          <section className="dash-card" aria-labelledby="vtop-portal-connector">
            <div className="dash-row"><KeyRound aria-hidden="true" /><h2 id="vtop-portal-connector">VTOP Live Portal Connector</h2></div>
            <div className="dash-row">
              <Link className="dash-button" to="/dashboard/academics?view=timetable">Open my VTOP timetable</Link>
              <Link className="dash-button" to="/dashboard/events?view=vtop">Open private VTOP events</Link>
            </div>
          </section>
        )}
        {tab === 'alerts' ? (
          <DashboardPages
            items={alerts}
            label="Alert"
            limit={2}
            empty={session ? 'No notifications yet.' : 'Sign in to see your notifications.'}
            renderItem={(alert) => (
              <article key={alert.id} className="dash-card">
                <div className="dash-row dash-between">
                  <span className={`dash-chip${alert.tier === 1 ? ' dash-chip-warn' : ''}`}>
                    {alert.tier === 1 ? 'Tier 1 · Personal' : 'Tier 2 · Module'}
                  </span>
                  <span className="dash-meta capitalize">{alert.module.toLowerCase()}</span>
                </div>
                <h2>{alert.title}</h2>
                <p className="dash-notification-body">{alert.body}</p>
                {!alert.isRead && session && (
                  <button type="button" className="dash-button justify-self-start" onClick={() => void handleMarkRead(alert.id)}>
                    Mark read
                  </button>
                )}
              </article>
            )}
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
