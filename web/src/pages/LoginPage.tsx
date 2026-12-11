import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import { FluidGrid } from '../components/landing/FluidGrid.tsx';
import { PageLogButton, usePageLog } from '../components/PageLog.tsx';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  updateTimetableReauthIntent,
  type GoogleOAuthUrlResponse,
} from '../lib/api.ts';
import './login.css';

export function LoginPage() {
  const [params] = useSearchParams();
  const reauthTimetable = params.get('reauth') === 'timetable';
  const [session, setSession] = useState(() => getStoredSession());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = usePageLog();
  const agent = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod/i.test(agent);
  const embedded = /WhatsApp|Instagram|FBAN|FBAV|; wv\)/i.test(agent) ||
    (/iPhone|iPad|iPod/i.test(agent) && /AppleWebKit/i.test(agent) && !/Safari\//i.test(agent));
  const [copied, setCopied] = useState(false);

  async function signIn() {
    if (busy || embedded) return;
    setBusy(true);
    setError(null);
    try {
      const callback = window.location.origin + '/dashboard/notifications';
      const { url } = await apiRequest<GoogleOAuthUrlResponse>(
        '/api/v1/auth/google/url?redirectTo=' + encodeURIComponent(callback),
        { token: '', signal: AbortSignal.timeout?.(15_000) }
      );
      updateTimetableReauthIntent(reauthTimetable);
      window.location.assign(url);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Google sign-in timed out. Check your connection and try again.'
          : err instanceof Error && err.message
          ? err.message
          : 'Google sign-in is currently unavailable. Please try again later.';
      log({ text: message, error: true });
      setError(message);
      setBusy(false);
    }
  }

  async function copySignInLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin + window.location.pathname + window.location.search);
      setCopied(true);
    } catch {
      setError('Use the browser menu to copy this page’s address.');
    }
  }

  function signOut() {
    saveStoredSession(null);
    setSession(null);
  }

  return (
    <div className="vitsy login">
      <FluidGrid />
      <main className="login-stage">
        <PageLogButton className="page-log-public" />
        <Link to="/" className="login-back">
          <img src="/login/back.png" alt="" />
          Back
        </Link>
        <section className="login-panel" aria-labelledby="login-heading">
          <h1 id="login-heading" className="sr-only">
            Student sign in
          </h1>
          <img className="login-avatar" src="/login/avatar.png" alt="" />
          {session && !reauthTimetable ? (
            <div className="login-error" style={{ top: '47%' }}>
              <p style={{ margin: '0 0 0.75rem', color: '#111' }}>
                Signed in as {session.user.fullName} ({session.user.vitEmail})
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <Link
                  to="/dashboard/notifications"
                  style={{
                    background: '#2b6be0',
                    color: '#fff',
                    padding: '0.5rem 1rem',
                    fontFamily: 'Anton, sans-serif',
                    fontWeight: 400,
                  }}
                >
                  Connect VTOP →
                </Link>
                <Link
                  to="/dashboard"
                  style={{
                    background: '#fff',
                    color: '#111',
                    padding: '0.5rem 1rem',
                    fontFamily: 'Anton, sans-serif',
                    fontWeight: 400,
                  }}
                >
                  Open Dashboard →
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  style={{
                    background: '#0c0c0f',
                    color: '#fff',
                    border: '1px solid #272730',
                    padding: '0.5rem 1rem',
                    cursor: 'pointer',
                  }}
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : embedded ? (
            <>
              <button className="google-login" type="button" onClick={() => void copySignInLink()}>
                {copied ? 'Link copied' : 'Copy sign-in link'}
              </button>
              <p className="login-error login-browser-help" role="status">
                {error ?? 'Open this page in Safari or Chrome to sign in with Google.'}
              </p>
            </>
          ) : (
            <>
              <button type="button" onClick={() => void signIn()} disabled={busy} className="google-login">
                <img src="/login/google.png" alt="" />
                {busy ? 'Opening Google…' : 'Sign in with Google'}
              </button>
              {mobile && !error && (
                <p className="login-error login-browser-help">If Google shows an error, open this page directly in Safari or Chrome.</p>
              )}
              {error && (
                <p
                  className="login-error"
                  role="alert"
                  style={{
                    color: '#fff',
                    background: 'rgba(12, 12, 15, 0.9)',
                    border: '2px solid #000',
                    padding: '0.45rem 0.75rem',
                    margin: 0,
                  }}
                >
                  {error}
                </p>
              )}
            </>
          )}
        </section>
        <DominoRun color="orange" layout="vertical" />
        <DominoRun color="pink" layout="ring" />
        <DominoRun color="green" layout="ring" />
      </main>
    </div>
  );
}
