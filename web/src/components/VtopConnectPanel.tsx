import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type VtopConnectResponse,
  type VtopStatusResponse,
} from '../lib/api.ts';
import { StatusBadge } from './StatusBadge.tsx';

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
      <section className="rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 text-xs">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
          <h2 className="font-anton text-base tracking-wide text-white">
            VTOP Live Events &amp; Portal Sync
          </h2>
        </div>
        <p className="mt-2 text-[#d4d4dc]">
          Sign in with your VIT email first, then enter or save your VTOP credentials to fetch live
          events and register directly on VTOP.
        </p>
      </section>
    );
  }

  return (
    <section className="vitsy-card rounded-lg border border-[#2b6be0]/60 bg-[#0c0c0f] p-5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#272730] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-base tracking-wide text-white">
              VTOP Live Portal Connector
            </h2>
            {status?.connected ? (
              <StatusBadge
                label={status.savedCredentials ? 'Saved & Connected' : 'Session Connected'}
                tone="good"
              />
            ) : (
              <StatusBadge label="Credentials Needed" tone="warn" />
            )}
          </div>
          <p className="mt-1 text-[#d4d4dc]">
            Enter your VTOP credentials (or save them encrypted) to fetch real events and push
            registrations back to VTOP.
          </p>
        </div>

        {status?.connected && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSyncNow()}
              className="vitsy-btn inline-flex h-8 cursor-pointer items-center gap-1.5 rounded bg-[#2b6be0] px-3 text-xs font-semibold text-white hover:bg-[#235ac2] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{busy ? 'Syncing…' : 'Sync Live Events'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClearCredentials()}
              className="vitsy-btn inline-flex h-8 cursor-pointer items-center gap-1 rounded border border-[#3f3f4d] bg-[#16161c] px-2.5 text-xs font-medium text-[#d4d4dc] hover:border-[#ff4d5a] hover:text-[#ff4d5a] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="vitsy-slide-down mt-3 flex items-center gap-2 rounded border border-[#ff4d5a]/50 bg-[#2a0c10] px-3 py-2 text-xs text-[#ff9aa2]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#ff4d5a]" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="vitsy-slide-down mt-3 flex items-center gap-2 rounded border border-[#55d89a]/50 bg-[#0b2619] px-3 py-2 text-xs text-[#98f5c7]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#55d89a]" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {(!status?.connected || !compact || Boolean(captchaDataUrl)) && (
        <form onSubmit={(e) => void handleConnect(e)} className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#d4d4dc]">Portal</span>
              <select
                value={portal}
                onChange={(e) => setPortal(e.target.value as 'VTOP' | 'EVENTS_PORTAL')}
                className="h-9 w-full rounded border border-[#3f3f4d] bg-[#000000] px-2.5 text-xs text-white"
              >
                <option value="VTOP">VTOP Student Portal</option>
                <option value="EVENTS_PORTAL">VIT Events Portal (events.vit.ac.in)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#d4d4dc]">
                {portal === 'VTOP' ? 'VTOP Username / RegNo' : 'VIT Events Email'}
              </span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={portal === 'VTOP' ? '23BCE1042' : 'name@vitstudent.ac.in'}
                className="h-9 w-full rounded border border-[#3f3f4d] bg-[#000000] px-3 text-xs text-white placeholder:text-[#7c7c8e]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#d4d4dc]">VTOP Password</span>
              <input
                type="password"
                required={!challengeId}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter VTOP password"
                className="h-9 w-full rounded border border-[#3f3f4d] bg-[#000000] px-3 text-xs text-white placeholder:text-[#7c7c8e]"
              />
            </label>
          </div>

          {captchaDataUrl && (
            <div className="vitsy-slide-down flex flex-wrap items-center gap-3 rounded border border-[#fdd633]/60 bg-[#16140a] p-3">
              <img
                src={captchaDataUrl}
                alt="VTOP CAPTCHA"
                className="h-12 rounded border border-[#3f3f4d] bg-white px-2"
              />
              <div className="flex-1 min-w-[180px]">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[#fdd633]">
                    Enter Portal CAPTCHA
                  </span>
                  <input
                    type="text"
                    required
                    value={captchaText}
                    onChange={(e) => setCaptchaText(e.target.value.toUpperCase())}
                    placeholder="Type characters shown"
                    className="h-9 w-full rounded border border-[#fdd633]/60 bg-[#000000] px-3 font-mono-tabular text-xs text-white"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d4d4dc]">
              <input
                type="checkbox"
                checked={saveCredentials}
                onChange={(e) => setSaveCredentials(e.target.checked)}
                className="h-4 w-4 accent-[#2b6be0]"
              />
              <Lock className="h-3.5 w-3.5 text-[#55d89a]" aria-hidden="true" />
              <span>Permanently save VTOP credentials (AES-256 encrypted)</span>
            </label>

            <button
              type="submit"
              disabled={busy || !username.trim()}
              className="vitsy-btn inline-flex h-9 cursor-pointer items-center gap-2 rounded bg-white px-4 text-xs font-bold text-black hover:bg-[#e8e8ee] disabled:cursor-not-allowed disabled:opacity-50"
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
    </section>
  );
}
