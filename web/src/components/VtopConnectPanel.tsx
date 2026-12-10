import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, CheckCircle2, KeyRound, Lock, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type VtopStatusResponse,
} from '../lib/api.ts';
import {
  clearVtopSyncFeedback,
  resetVtopSyncChallenge,
  runVtopBackgroundSync,
  runVtopConnect,
  useVtopSyncState,
} from '../lib/vtop-sync.ts';

interface VtopConnectPanelProps {
  onSynced?: () => void;
  compact?: boolean;
}

function fetchVtopStatus() {
  return apiRequest<VtopStatusResponse>('/api/v1/integration/vtop/status').catch(() => null);
}

export function VtopConnectPanel({ onSynced, compact = false }: VtopConnectPanelProps) {
  const session = getStoredSession();
  const userId = session?.user.id;
  const [status, setStatus] = useState<VtopStatusResponse | null>(null);
  const [portal, setPortal] = useState<'VTOP' | 'EVENTS_PORTAL'>('VTOP');
  const [username, setUsername] = useState(session?.user.regNo ?? '');
  const [password, setPassword] = useState('');
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [captchaText, setCaptchaText] = useState('');
  const [clearing, setClearing] = useState(false);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');
  const connectedToStudentPortal = status?.portal !== 'EVENTS_PORTAL';

  const syncState = useVtopSyncState();
  const busy = syncState.busy || clearing;
  const challengeId = syncState.challengeId;
  const captchaDataUrl = syncState.captchaDataUrl;
  const error = localError || syncState.error;
  const notice = localNotice || syncState.notice;

  async function loadStatus() {
    const nextStatus = await fetchVtopStatus();
    if (nextStatus) setStatus(nextStatus);
  }

  function startNewLogin() {
    resetVtopSyncChallenge();
    setCaptchaText('');
    setPassword('');
    setLocalError('');
    setLocalNotice('');
    clearVtopSyncFeedback();
  }

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void fetchVtopStatus().then((nextStatus) => {
      if (!active || !nextStatus) return;
      setStatus(nextStatus);
      if (nextStatus.vtopUsername) setUsername(nextStatus.vtopUsername);
      if (nextStatus.portal) setPortal(nextStatus.portal);
    });
    return () => {
      active = false;
    };
  }, [userId, syncState.statusVersion]);

  useEffect(() => {
    if (syncState.statusVersion > 0) {
      onSynced?.();
    }
  }, [syncState.statusVersion]);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!session || busy) return;
    setLocalError('');
    setLocalNotice('');
    clearVtopSyncFeedback();

    const res = await runVtopConnect({
      username,
      password,
      saveCredentials,
      portal,
      challengeId,
      captcha: captchaText,
    });

    if (res.captchaRequired) {
      setCaptchaText('');
      setPassword('');
    } else if (res.ok) {
      setCaptchaText('');
      setPassword('');
    }
  }

  async function handleSyncEvents() {
    if (!session || busy) return;
    setLocalError('');
    setLocalNotice('');
    await runVtopBackgroundSync('events');
  }

  async function handleSyncTimetable() {
    if (!session || busy) return;
    setLocalError('');
    setLocalNotice('');
    await runVtopBackgroundSync('timetable');
  }

  async function handleClearCredentials() {
    if (!session || busy) return;
    setClearing(true);
    setLocalError('');
    setLocalNotice('');
    clearVtopSyncFeedback();
    try {
      await apiRequest('/api/v1/integration/vtop/credentials', { method: 'DELETE' });
      setStatus(null);
      resetVtopSyncChallenge();
      setCaptchaText('');
      setPassword('');
      setLocalNotice('VTOP disconnected. Saved credentials and synced data were removed.');
      await loadStatus();
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Could not clear VTOP credentials');
    } finally {
      setClearing(false);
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

        {(status?.connected || status?.vtopUsername) && (
          <div className="dash-row" style={{ flexWrap: 'wrap' }}>
            {status.connected && (
              <button
                type="button"
                disabled={busy || Boolean(challengeId)}
                onClick={() => void handleSyncEvents()}
                className="dash-button dash-primary"
              >
                <RefreshCw
                  className={syncState.busy && syncState.activeTask === 'events' ? 'animate-spin' : undefined}
                  aria-hidden="true"
                />
                <span>
                  {syncState.busy && syncState.activeTask === 'events'
                    ? 'Syncing Events…'
                    : 'Sync Live Events'}
                </span>
              </button>
            )}
            {status.connected && connectedToStudentPortal && (
              <button
                type="button"
                disabled={busy || Boolean(challengeId)}
                onClick={() => void handleSyncTimetable()}
                className="dash-button"
              >
                <CalendarDays
                  className={syncState.busy && syncState.activeTask === 'timetable' ? 'animate-spin' : undefined}
                  aria-hidden="true"
                />
                <span>
                  {syncState.busy && syncState.activeTask === 'timetable'
                    ? 'Syncing Timetable…'
                    : 'Sync Timetable'}
                </span>
              </button>
            )}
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
        {portal === 'VTOP'
          ? 'Connect your VTOP student account to sync live events. Your timetable is fetched once automatically and can be refreshed manually anytime. Syncing continues in the background if you switch tabs.'
          : 'Connect your VIT Events Portal account to sync events. Syncing continues in the background if you switch tabs.'}
      </p>

      {syncState.busy && (
        <div className="dash-feedback dash-row" role="status">
          <RefreshCw className="animate-spin" aria-hidden="true" />
          <span>
            Syncing in background — you can switch to any other tab and a popup notification will
            appear when it finishes.
          </span>
        </div>
      )}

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
          <div className="dash-form-fields">
            <label>
              <span>Portal</span>
              <select
                value={portal}
                disabled={busy || Boolean(challengeId)}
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
                name="username"
                autoComplete="username"
                required
                readOnly={busy || Boolean(challengeId)}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={portal === 'VTOP' ? '23BCE1042' : 'name@vitstudent.ac.in'}
              />
            </label>

            {!challengeId && <label>
              <span>VTOP Password</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                readOnly={busy}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter VTOP password"
              />
            </label>}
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
                <p className="dash-meta">Enter the CAPTCHA to continue. To enter a different password, start a new VTOP login.</p>
              </div>
              <button type="button" className="dash-button" disabled={busy} onClick={startNewLogin}>
                Start a new VTOP login
              </button>
            </div>
          )}

          <div className="dash-row dash-between">
            <div className="dash-row text-xs font-semibold">
              <input
                id="vtop-save-creds"
                type="checkbox"
                checked={saveCredentials}
                disabled={busy || Boolean(challengeId)}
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
                    ? 'Reconnect & Sync'
                    : portal === 'VTOP' ? 'Connect VTOP & Sync' : 'Connect & Sync Events'}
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
