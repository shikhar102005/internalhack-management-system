import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Bell, ShieldCheck } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  type NotificationRecord,
  type StoredSession,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { VtopConnectPanel } from '../components/VtopConnectPanel.tsx';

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
  };
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<StoredSession | null>(() => getStoredSession());
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const callbackRef = useRef<ReturnType<typeof readOAuthCallbackParams> | null>(null);
  if (callbackRef.current === null) {
    callbackRef.current = readOAuthCallbackParams();
  }
  const exchangePromiseRef = useRef<Promise<{
    user: StoredSession['user'];
    session: { accessToken: string; refreshToken: string };
  }> | null>(null);

  const [exchangingOAuth, setExchangingOAuth] = useState<boolean>(() =>
    Boolean(callbackRef.current?.accessToken || callbackRef.current?.oauthError)
  );

  async function loadNotifications() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<{ notifications: NotificationRecord[] }>(
        '/api/v1/notifications'
      );
      setNotifications(res.notifications);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications');
    }
  }

  useEffect(() => {
    let active = true;
    const { oauthError, accessToken, refreshToken } = callbackRef.current ?? {
      oauthError: null,
      accessToken: null,
      refreshToken: '',
    };

    if (oauthError) {
      window.history.replaceState(null, '', window.location.pathname);
      queueMicrotask(() => {
        if (!active) return;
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
        })
        .catch((err: unknown) => {
          if (!active) return;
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
  }, []);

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

  // Redirect unauthenticated users straight to the unified VITSY /login page (unless finishing OAuth callback)
  if (!session && !exchangingOAuth && !error) {
    return <Navigate to="/login" replace />;
  }

  if (!session) {
    return (
      <div className="space-y-4">
        <div className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-6 text-sm text-[#d4d4dc]">
          {error ? (
            <div className="space-y-3">
              <p role="alert" className="text-[#ff9aa2]">
                {error}
              </p>
              <button
                type="button"
                onClick={() => navigate('/login', { replace: true })}
                className="vitsy-btn inline-flex h-9 cursor-pointer items-center rounded bg-[#2b6be0] px-4 text-xs font-bold text-white"
              >
                Back to Sign In
              </button>
            </div>
          ) : (
            <p>Completing Google Sign-In…</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl text-white">
            VTOP Credentials &amp; Smart Alerts
          </h1>
          <p className="mt-1 text-sm text-[#d4d4dc]">
            Store your VTOP credentials once so Events, Academics, and Hostel tabs can fetch and
            sync live portal data automatically.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="vitsy-slide-down rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="vitsy-slide-down rounded border border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      {/* Primary VTOP Credential Vault when logged in */}
      <VtopConnectPanel onSynced={() => void loadNotifications()} />

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-5">
          <div className="vitsy-card space-y-3 rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
              <h2 className="font-anton text-base tracking-wide text-white">Authenticated Session</h2>
            </div>
            <div className="space-y-1.5 rounded border border-[#272730] bg-black p-3">
              <p className="font-semibold text-white">{session.user.fullName}</p>
              <p className="font-mono-tabular text-[#d4d4dc]">{session.user.vitEmail}</p>
              <p className="font-mono-tabular text-[#9e9eae]">
                Role: {session.user.role}
                {session.user.regNo ? ` · ${session.user.regNo}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                saveStoredSession(null);
                setSession(null);
                setNotifications([]);
                navigate('/login', { replace: true });
              }}
              className="vitsy-btn inline-flex h-9 w-full cursor-pointer items-center justify-center rounded border border-[#3f3f4d] bg-black text-xs font-semibold text-white hover:border-[#ff4d5a] hover:text-[#ff9aa2]"
            >
              Sign Out
            </button>
          </div>
        </section>

        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Ranked Notification Feed</h2>
          </div>

          {notifications.length === 0 ? (
            <div className="rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs text-[#d4d4dc]">
              No notifications yet. Connecting VTOP, posting a Lost &amp; Found item, or registering
              for an event triggers ranked alerts here.
            </div>
          ) : (
            notifications.map((n, idx) => (
              <article
                key={n.id}
                className="vitsy-card vitsy-stagger space-y-2 rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
                style={{ '--stagger': idx } as React.CSSProperties}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      label={n.tier === 1 ? 'Tier 1 · Requirement' : 'Tier 2 · Module'}
                      tone={n.tier === 1 ? 'warn' : 'neutral'}
                    />
                    <span className="font-mono-tabular text-[#9e9eae]">{n.module}</span>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(n.id)}
                      className="cursor-pointer text-[#4ca1fe] hover:underline"
                    >
                      Mark read
                    </button>
                  )}
                </div>
                <h3 className="text-sm font-bold text-white">{n.title}</h3>
                <p className="text-[#d4d4dc]">{n.body}</p>
              </article>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
