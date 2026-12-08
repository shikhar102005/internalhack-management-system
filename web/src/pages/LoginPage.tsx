import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import { FluidGrid } from '../components/landing/FluidGrid.tsx';
import { apiRequest, type GoogleOAuthUrlResponse } from '../lib/api.ts';
import './login.css';

export function LoginPage() {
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
      window.location.assign(url);
    } catch {
      setError('Google sign-in is currently unavailable. Please try again later.');
      setBusy(false);
    }
  }
  return <div className="vitsy login">
    <FluidGrid />
    <main className="login-stage">
      <Link to="/" className="login-back"><img src="/login/back.png" alt="" />Back</Link>
      <section className="login-panel" aria-labelledby="login-heading">
        <h1 id="login-heading" className="sr-only">Student sign in</h1>
        <img className="login-avatar" src="/login/avatar.png" alt="" />
        <button onClick={() => void signIn()} disabled={busy} className="google-login">
          <img src="/login/google.png" alt="" />
          {busy ? 'Opening Google…' : 'Sign in with Google'}
        </button>
        {error && <p role="alert" className="login-error">{error}</p>}
      </section>
      <DominoRun color="orange" layout="vertical" />
      <DominoRun color="pink" layout="ring" />
      <DominoRun color="green" layout="ring" />
    </main>
  </div>;
}
