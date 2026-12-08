import { useEffect, useState } from 'react';
import { Bell, KeyRound, ShieldCheck } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  isAllowedCampusEmail,
  saveStoredSession,
  type AuthConfigResponse,
  type GoogleOAuthUrlResponse,
  type NotificationRecord,
  type StoredSession,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function NotificationsPage() {
  const [session, setSession] = useState<StoredSession | null>(() => getStoredSession());
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [regNo, setRegNo] = useState('');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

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
    apiRequest<AuthConfigResponse>('/api/v1/auth/config')
      .then((cfg) => {
        if (active) setAuthConfig(cfg);
      })
      .catch(() => {
        // Non-critical: fall back to default form display
      });

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const queryParams = new URLSearchParams(window.location.search);
    const oauthError =
      hashParams.get('error_description') ??
      hashParams.get('error') ??
      queryParams.get('error_description') ??
      queryParams.get('error');
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token') ?? '';

    if (oauthError) {
      window.history.replaceState(null, '', window.location.pathname);
      queueMicrotask(() => {
        if (active) setError(oauthError);
      });
    } else if (accessToken) {
      window.history.replaceState(null, '', window.location.pathname);
      queueMicrotask(() => {
        if (active) setBusy(true);
      });
      apiRequest<{
        user: StoredSession['user'];
        session: { accessToken: string; refreshToken: string };
      }>('/api/v1/auth/session', {
        method: 'POST',
        body: JSON.stringify({ accessToken, refreshToken }),
      })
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
          if (active) setBusy(false);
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

  async function handleGoogleSignIn() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const redirectTo = `${window.location.origin}/dashboard/notifications`;
      const res = await apiRequest<GoogleOAuthUrlResponse>(
        `/api/v1/auth/google/url?redirectTo=${encodeURIComponent(redirectTo)}`
      );
      window.location.assign(res.url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to start Google sign-in');
      setBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (
      authConfig?.restrictToVitDomains &&
      !isAllowedCampusEmail(email, authConfig.allowedDomains)
    ) {
      setError(
        `Only VIT accounts (${authConfig.allowedDomains.map((d) => `@${d}`).join(', ')}) are allowed to sign in.`
      );
      return;
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{
          user: StoredSession['user'];
          session: { accessToken: string; refreshToken: string };
        }>('/api/v1/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        const next: StoredSession = {
          accessToken: res.session.accessToken,
          refreshToken: res.session.refreshToken,
          user: res.user,
        };
        saveStoredSession(next);
        setSession(next);
        setNotice(`Signed in as ${res.user.fullName}.`);
      } else {
        const res = await apiRequest<{
          user: StoredSession['user'];
          session: { accessToken: string; refreshToken: string } | null;
        }>('/api/v1/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            fullName,
            regNo: regNo.trim() || undefined,
          }),
        });
        if (res.session) {
          const next: StoredSession = {
            accessToken: res.session.accessToken,
            refreshToken: res.session.refreshToken,
            user: res.user,
          };
          saveStoredSession(next);
          setSession(next);
        }
        setNotice(
          res.session
            ? `Account created and signed in as ${res.user.fullName}.`
            : 'Account registered in Supabase Auth. Check your email if confirmation is enabled.'
        );
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#f3ece3]">
          2-Tier Smart Alerts &amp; Supabase Account
        </h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Tier 1 active personal matches always surface before Tier 2 module preference notifications.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-[#2f7b50] bg-[#1d3326] px-4 py-2.5 text-xs text-[#8fe2b0]">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-5">
          {session ? (
            <div className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-5 text-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[#f3ece3]">Authenticated Session</h2>
              </div>
              <div className="space-y-1.5 rounded border border-[#3d342b] bg-[#1a1714] p-3">
                <p className="font-semibold text-[#f3ece3]">{session.user.fullName}</p>
                <p className="font-mono-tabular text-[#c4b6a6]">{session.user.vitEmail}</p>
                <p className="font-mono-tabular text-[#a69888]">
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
                }}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded border border-[#5a4d40] bg-[#1a1714] text-xs font-semibold text-[#f3ece3] hover:bg-[#322b24]"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleAuthSubmit}
              className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-5 text-xs"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-[#f3ece3]">
                    {mode === 'login' ? 'Sign In' : 'Create Student Account'}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setMode((m) => (m === 'login' ? 'signup' : 'login'))}
                  className="cursor-pointer text-xs font-medium text-[#a7c6ff] hover:underline"
                >
                  {mode === 'login' ? 'Need an account?' : 'Have an account?'}
                </button>
              </div>

              {mode === 'signup' && (
                <>
                  <input
                    type="text"
                    required
                    minLength={2}
                    aria-label="Full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full Name (e.g., Aarav Sharma)"
                    className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 text-[#f3ece3] placeholder:text-[#a69888]"
                  />
                  <input
                    type="text"
                    aria-label="Registration number"
                    value={regNo}
                    onChange={(e) => setRegNo(e.target.value)}
                    placeholder="Reg No (optional, e.g., 23BCE1042)"
                    className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 font-mono-tabular text-[#f3ece3] placeholder:text-[#a69888]"
                  />
                </>
              )}

              <input
                type="email"
                required
                aria-label="VIT Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@vitstudent.ac.in"
                className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 text-[#f3ece3] placeholder:text-[#a69888]"
              />
              <input
                type="password"
                required
                minLength={8}
                aria-label="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 8 chars)"
                className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 text-[#f3ece3] placeholder:text-[#a69888]"
              />

              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-[#f3ece3] font-bold text-[#1a1714] hover:bg-[#e4d8c8] disabled:opacity-50"
              >
                {busy
                  ? 'Connecting…'
                  : mode === 'login'
                    ? 'Sign In via Supabase Auth'
                    : 'Register Account'}
              </button>

              <div className="flex items-center gap-2 py-1 text-[11px] text-[#a69888]">
                <span className="h-px flex-1 bg-[#3d342b]" aria-hidden="true" />
                <span>or</span>
                <span className="h-px flex-1 bg-[#3d342b]" aria-hidden="true" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded border border-[#5a4d40] bg-[#1a1714] px-3 font-semibold text-[#f3ece3] transition-colors hover:bg-[#322b24] disabled:opacity-50"
              >
                <svg
                  className="h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.2-1.5 3.6-5.4 3.6-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.6 0 9.4-4 9.4-9.5 0-.6-.1-1.1-.2-1.6H12z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>

              {authConfig?.restrictToVitDomains && (
                <p className="rounded border border-[#5a4d40] bg-[#1a1714] px-3 py-2 text-[11px] text-[#f5b47c]">
                  VIT domain restriction active:{' '}
                  {authConfig.allowedDomains.map((d) => `@${d}`).join(', ')} only.
                </p>
              )}
            </form>
          )}
        </section>

        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Ranked Notification Feed</h2>
          </div>

          {!session ? (
            <div className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5 text-xs text-[#c4b6a6]">
              Sign in on the left to inspect your personalized Tier 1 requirement alerts and Tier 2
              module notifications.
            </div>
          ) : notifications.length === 0 ? (
            <div className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5 text-xs text-[#c4b6a6]">
              No notifications yet. Posting a Lost &amp; Found item, syncing VTOP, or registering for
              an event triggers ranked alerts here.
            </div>
          ) : (
            notifications.map((n) => (
              <article
                key={n.id}
                className="space-y-2 rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      label={n.tier === 1 ? 'Tier 1 · Requirement' : 'Tier 2 · Module'}
                      tone={n.tier === 1 ? 'warn' : 'neutral'}
                    />
                    <span className="font-mono-tabular text-[#a69888]">{n.module}</span>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(n.id)}
                      className="cursor-pointer text-[#a7c6ff] hover:underline"
                    >
                      Mark read
                    </button>
                  )}
                </div>
                <h3 className="text-sm font-bold text-[#f3ece3]">{n.title}</h3>
                <p className="text-[#c4b6a6]">{n.body}</p>
              </article>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
