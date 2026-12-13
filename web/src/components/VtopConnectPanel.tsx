import {
  vtopCredentialsRejectedMessage, vtopImageRejectedMessage, vtopOfficialLoginUrl, vtopPasswordRequiredMessage,
  vtopPortalContinuationMessage, vtopRetryMessage, vtopVerificationMessage,
} from '../../../shared/vtop-feedback.ts';
import { useEffect, useEffectEvent, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, CheckCircle2, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { VtopTimetableImport } from './VtopTimetableImport.tsx';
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

function fetchVtopStatus(signal: AbortSignal) {
  return apiRequest<VtopStatusResponse>('/api/v1/integration/vtop/status', { signal }).catch(() => null);
}

export function VtopConnectPanel({ onSynced, compact = false }: VtopConnectPanelProps) {
  const session = getStoredSession();
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const userId = session?.user.id;
  const [status, setStatus] = useState<VtopStatusResponse | null>(null);
  const [draft, setDraft] = useState<{ portal: VtopStatusResponse['portal']; username: string }>();
  const [statusRefresh, setStatusRefresh] = useState(0);
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const passwordId = useId();
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [captchaText, setCaptchaText] = useState('');
  const [clearing, setClearing] = useState(false);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');
  const connectedToStudentPortal = status?.portal !== 'EVENTS_PORTAL';

  const syncState = useVtopSyncState();
  const busy = syncState.busy || clearing;
  const challenge = syncState.challenge?.ownerId === userId ? syncState.challenge : null;
  const challengeId = challenge?.id;
  const captchaDataUrl = challenge?.image;
  const portal = challenge?.portal ?? draft?.portal ?? status?.portal ?? 'VTOP';
  const enteredUsername = challenge?.username ?? draft?.username ?? status?.vtopUsername ?? session?.user.regNo ?? '';
  const username = portal === 'VTOP' ? enteredUsername.toUpperCase() : enteredUsername;
  const error = localError || syncState.error;
  const needsPortalSignIn = error === vtopVerificationMessage || error === vtopPortalContinuationMessage;
  const needsPassword = error === vtopPasswordRequiredMessage || error === vtopCredentialsRejectedMessage;
  const showRecovery = needsPortalSignIn || (portal === 'VTOP' &&
    (error === vtopRetryMessage || error === vtopImageRejectedMessage || error === vtopCredentialsRejectedMessage));
  const hasStoredConnection = Boolean(!needsPassword && status?.portal === portal &&
    status.vtopUsername?.toUpperCase() === username.trim().toUpperCase() &&
    (status.hasActiveSession || status.savedCredentials));
  const notice = localNotice || syncState.notice;

  function startNewLogin() {
    resetVtopSyncChallenge();
    setCaptchaText('');
    setPassword('');
    setPasswordVisible(false);
    setLocalError('');
    setLocalNotice('');
    clearVtopSyncFeedback();
  }

  function selectPortal(nextPortal: VtopStatusResponse['portal']) {
    startNewLogin();
    const signedInUsername = nextPortal === 'EVENTS_PORTAL' ? session?.user.vitEmail : session?.user.regNo;
    const nextUsername = status?.portal === nextPortal ? status.vtopUsername ?? signedInUsername : signedInUsername;
    setDraft({ username: nextUsername ?? '', portal: nextPortal });
  }

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void fetchVtopStatus(controller.signal).then(nextStatus => {
      if (!controller.signal.aborted && nextStatus) setStatus(nextStatus);
    });
    return () => controller.abort();
  }, [userId, statusRefresh, syncState.statusVersion]);

  const notifySynced = useEffectEvent(() => onSynced?.());
  useEffect(() => {
    if (syncState.statusVersion > 0) {
      notifySynced();
    }
  }, [syncState.statusVersion]);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!session || busy) return;
    setLocalError('');
    setLocalNotice('');
    clearVtopSyncFeedback();
    setDraft({ username, portal });
    setPasswordVisible(false);

    const res = await runVtopConnect(challengeId ? { challengeId, captcha: captchaText } :
      { username, password, saveCredentials, portal });

    if (res.captchaRequired || res.ok || res.needsPortalSignIn) {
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
      setDraft(undefined);
      resetVtopSyncChallenge();
      setCaptchaText('');
      setPassword('');
      setPasswordVisible(false);
      setLocalNotice('VTOP disconnected. Saved credentials and synced data were removed.');
      setStatusRefresh(value => value + 1);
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
              {status.hasActiveSession ? 'Session saved' : 'Credentials saved'}
            </span>
          ) : (
            <span className="dash-chip dash-chip-warn">Live connection inactive</span>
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
            Syncing in the background. You can switch tabs while it runs.
          </span>
        </div>
      )}

      {showRecovery && (
        <div className="dash-feedback" role="status">
          <p>{error}</p>
          <div className="dash-row">
            <a className="dash-button" href={vtopOfficialLoginUrl} target="_blank" rel="noreferrer">Open VTOP Student Portal</a>
            {local && <Link className="dash-button" to="/dashboard/academics?view=timetable">Sync timetable in Chrome</Link>}
          </div>
        </div>
      )}
      <VtopTimetableImport showPortalLink={!showRecovery} />

      {error && !showRecovery && (
        <div role="alert" className="dash-feedback dash-error dash-row">
          <ShieldAlert aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="dash-feedback dash-row" role="status">
          <CheckCircle2 aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      {(!status?.connected || !compact || showRecovery || needsPassword || Boolean(challenge)) && (
        <form onSubmit={(e) => void handleConnect(e)} className="dash-form">
          <div className="dash-form-fields">
            <label>
              <span>Portal</span>
              <select
                value={portal}
                disabled={busy || Boolean(challengeId)}
                onChange={(e) => selectPortal(e.target.value as VtopStatusResponse['portal'])}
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
                autoCapitalize={portal === 'VTOP' ? 'characters' : 'none'}
                spellCheck={false}
                required
                readOnly={busy || Boolean(challengeId)}
                value={username}
                onChange={(e) => setDraft({
                  username: portal === 'VTOP' ? e.target.value.toUpperCase() : e.target.value,
                  portal,
                })}
                placeholder={portal === 'VTOP' ? '23BCE1042' : 'name@vitstudent.ac.in'}
              />
            </label>

            {!challengeId && <div className="dash-form">
              <label htmlFor={passwordId}>VTOP Password</label>
              <div className="dash-password-control">
                <input
                  id={passwordId}
                  className="dash-input"
                  type={passwordVisible ? 'text' : 'password'}
                  name="password"
                  autoComplete="current-password"
                  required={!hasStoredConnection}
                  readOnly={busy}
                  value={password}
                  onChange={(e) => {
                    if (!draft) setDraft({ username, portal });
                    setPassword(e.target.value);
                  }}
                  placeholder={hasStoredConnection ? 'Optional for a saved connection' : 'Enter VTOP password'}
                />
                <button type="button" className="dash-button" aria-controls={passwordId} disabled={busy}
                  onClick={() => setPasswordVisible(visible => !visible)}>
                  {passwordVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  {passwordVisible ? 'Hide password' : 'Show password'}
                </button>
              </div>
            </div>}
          </div>

          {(challengeId || captchaDataUrl) && (
            <div className="dash-card dash-row">
              {captchaDataUrl && (
                <img
                  src={captchaDataUrl}
                  alt="VTOP CAPTCHA"
                  className="h-auto max-w-full border-2 border-[#111] bg-white"
                />
              )}
              <div className="min-w-[180px] flex-1">
                <label className="dash-form">
                  <span>Enter Portal CAPTCHA</span>
                  <input
                    type="text"
                    required
                    value={captchaText}
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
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
                checked={password || challengeId ? saveCredentials : hasStoredConnection && Boolean(status?.savedCredentials)}
                disabled={busy || Boolean(challengeId) || !password}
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
              disabled={busy || (challengeId ? !captchaText.trim() : !username.trim() || (!password && !hasStoredConnection))}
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
