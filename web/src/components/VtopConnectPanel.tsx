import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type VtopConnectResponse,
  type VtopStatusResponse,
} from '../lib/api.ts';

interface VtopConnectPanelProps {
  onSynced?: () => void;
  compact?: boolean;
}

export function VtopConnectPanel({ onSynced, compact = false }: VtopConnectPanelProps) {
  const session = getStoredSession();
  const [status, setStatus] = useState<VtopStatusResponse | null>(null);
  const [portal, setPortal] = useState<'VTOP' | 'EVENTS_PORTAL'>('VTOP');
  const [username, setUsername] = useState(session?.user.regNo ?? '');
  const [password, setPassword] = useState('');
  const [saveCredentials, setSaveCredentials] = useState(true);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [captchaDataUrl, setCaptchaDataUrl] = useState<string | null>(null);
  const [captchaText, setCaptchaText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadStatus() {
    if (!getStoredSession()) return;
    try {
      const res = await apiRequest<VtopStatusResponse>('/api/v1/integration/vtop/status');
      setStatus(res);
      if (res.vtopUsername) setUsername(res.vtopUsername);
      if (res.portal) setPortal(res.portal);
    } catch {
      // Non-critical if backend is offline
    }
  }

  useEffect(() => {
    void loadStatus();
  }, [session?.user.id]);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!session || busy) return;
    setBusy(true);
    setError('');
    setNotice('');

    try {
      const res = await apiRequest<VtopConnectResponse>('/api/v1/integration/vtop/connect', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          saveCredentials,
          portal,
          ...(challengeId ? { challengeId, captcha: captchaText.trim() } : {}),
        }),
      });

      if (res.status === 'CAPTCHA_REQUIRED') {
        setChallengeId(res.challengeId ?? null);
        setCaptchaDataUrl(res.captchaDataUrl ?? null);
        setCaptchaText('');
        setNotice(res.message);
        return;
      }

      setChallengeId(null);
      setCaptchaDataUrl(null);
      setCaptchaText('');
      setPassword('');
      setNotice(res.message);
      await loadStatus();
      onSynced?.();
    } catch (err: unknown) {
      if (challengeId) {
        setChallengeId(null);
        setCaptchaDataUrl(null);
        setCaptchaText('');
      }
      setError(err instanceof Error ? err.message : 'Unable to connect to VTOP portal');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncNow() {
    if (!session || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        status: string;
        challengeId?: string;
        captchaDataUrl?: string;
        syncedEventsCount: number;
      }>('/api/v1/integration/vtop/sync-events', { method: 'POST', body: JSON.stringify({}) });
      if (res.status === 'CAPTCHA_REQUIRED') {
        setChallengeId(res.challengeId ?? null);
        setCaptchaDataUrl(res.captchaDataUrl ?? null);
        setCaptchaText('');
        setNotice('VTOP requested a fresh CAPTCHA. Enter it below to complete sync.');
      } else {
        setNotice(`Synced ${res.syncedEventsCount} live event(s) from VTOP.`);
        await loadStatus();
        onSynced?.();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to sync VTOP events');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearCredentials() {
    if (!session || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/v1/integration/vtop/credentials', { method: 'DELETE' });
      setStatus(null);
      setNotice('Saved VTOP credentials and session cookies removed.');
      await loadStatus();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not clear VTOP credentials');
    } finally {
      setBusy(false);
    }
  }

  if (!session) {
    return (
      <section className="dash-card">
        <header className="dash-row">
          <KeyRound aria-hidden="true" />
          <h2>VTOP Live Events &amp; Portal Sync</h2>
        </header>
        <p className="dash-meta">
          Sign in with your VIT email first, then enter or save your VTOP credentials to fetch live
          events and register directly on VTOP.
        </p>
      </section>
    );
  }

  return (
    <section className="dash-card dash-form">
      <header className="dash-row dash-between">
        <div className="dash-row">
          <KeyRound aria-hidden="true" />
          <h2>VTOP Live Portal Connector</h2>
          {status?.connected ? (
            <span className="dash-chip dash-chip-good">
              {status.savedCredentials ? 'Saved & Connected' : 'Session Connected'}
            </span>
          ) : (
            <span className="dash-chip dash-chip-warn">Credentials Needed</span>
          )}
        </div>

        {status?.connected && (
          <div className="dash-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSyncNow()}
              className="dash-button dash-primary"
            >
              <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
              <span>{busy ? 'Syncing…' : 'Sync Live Events'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClearCredentials()}
              className="dash-button"
            >
              <Trash2 aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </header>

      <p className="dash-meta">
        Enter your VTOP credentials (or save them encrypted) to fetch real events and push
        registrations back to VTOP.
      </p>

      {error && (
        <div role="alert" className="dash-feedback dash-error dash-row">
          <ShieldAlert aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="dash-feedback dash-row">
          <CheckCircle2 aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {(!status?.connected || !compact || Boolean(captchaDataUrl)) && (
        <form onSubmit={(e) => void handleConnect(e)} className="dash-form">
          <div className="dash-form-fields sm:grid-cols-3">
            <label>
              <span>Portal</span>
              <select
                value={portal}
                onChange={(e) => setPortal(e.target.value as 'VTOP' | 'EVENTS_PORTAL')}
              >
                <option value="VTOP">VTOP Student Portal</option>
                <option value="EVENTS_PORTAL">VIT Events Portal (events.vit.ac.in)</option>
              </select>
            </label>

            <label>
              <span>{portal === 'VTOP' ? 'VTOP Username / RegNo' : 'VIT Events Email'}</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={portal === 'VTOP' ? '23BCE1042' : 'name@vitstudent.ac.in'}
              />
            </label>

            <label>
              <span>VTOP Password</span>
              <input
                type="password"
                required={!challengeId}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter VTOP password"
              />
            </label>
          </div>

          {(challengeId || captchaDataUrl) && (
            <div className="dash-card dash-row">
              {captchaDataUrl && (
                <img
                  src={captchaDataUrl}
                  alt="VTOP CAPTCHA"
                  className="h-12 border-2 border-[#111] bg-white px-2"
                />
              )}
              <div className="min-w-[180px] flex-1">
                <label className="dash-form">
                  <span>Enter Portal CAPTCHA</span>
                  <input
                    type="text"
                    required
                    value={captchaText}
                    onChange={(e) => setCaptchaText(e.target.value.toUpperCase())}
                    placeholder="Type characters shown"
                    className="dash-input font-mono-tabular"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="dash-row dash-between">
            <div className="dash-row text-xs font-semibold">
              <input
                id="vtop-save-creds"
                type="checkbox"
                checked={saveCredentials}
                onChange={(e) => setSaveCredentials(e.target.checked)}
                className="h-4 w-4 accent-[#111]"
              />
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <label htmlFor="vtop-save-creds" className="cursor-pointer font-semibold">
                Permanently save VTOP credentials (AES-256 encrypted)
              </label>
            </div>

            <button
              type="submit"
              disabled={busy || !username.trim()}
              className="dash-button dash-primary"
            >
              {busy
                ? 'Connecting to VTOP…'
                : challengeId
                  ? 'Verify CAPTCHA & Sync'
                  : status?.connected
                    ? 'Reconnect & Sync Events'
                    : 'Connect VTOP & Fetch Events'}
            </button>
          </div>
        </form>
      )}

      <div className="dash-row">
        <Link className="dash-button" to="/dashboard/academics?view=timetable">
          Open my VTOP timetable
        </Link>
        <Link className="dash-button" to="/dashboard/events?view=vtop">
          Open private VTOP events
        </Link>
      </div>
    </section>
  );
}
