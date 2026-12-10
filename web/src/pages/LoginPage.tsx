import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import { FluidGrid } from '../components/landing/FluidGrid.tsx';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  TIMETABLE_REAUTH_KEY,
  type GoogleOAuthUrlResponse,
} from '../lib/api.ts';
import './login.css';

export function LoginPage() {
  const [params] = useSearchParams();
  const reauthTimetable = params.get('reauth') === 'timetable';
  const [session, setSession] = useState(() => getStoredSession());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const callback = window.location.origin + '/dashboard/notifications';
      const { url } = await apiRequest<GoogleOAuthUrlResponse>(
        '/api/v1/auth/google/url?redirectTo=' + encodeURIComponent(callback)
      );
      if (reauthTimetable) sessionStorage.setItem(TIMETABLE_REAUTH_KEY, '1');
      else sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
      window.location.assign(url);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Google sign-in is currently unavailable. Please try again later.'
      );
      setBusy(false);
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
          ) : (
            <button type="button" onClick={() => void signIn()} disabled={busy} className="google-login">
              <img src="/login/google.png" alt="" />
              {busy ? 'Opening Google…' : 'Sign in with Google'}
            </button>
          )}
          {error && (
            <p role="alert" className="login-error">
              {error}
            </p>
          )}
        </section>
        <DominoRun color="orange" layout="vertical" />
        <DominoRun color="pink" layout="ring" />
        <DominoRun color="green" layout="ring" />
      </main>
    </div>
  );
}
