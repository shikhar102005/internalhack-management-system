import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { MessageCircle, ExternalLink } from 'lucide-react';
import { hostelWhatsAppPhonePattern, normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.ts';
import { apiRequest, getStoredSession, type StoredSession } from '../lib/api.ts';
import { dashboardError } from './DashboardPage.tsx';
import { HostelWhatsAppDevice } from './HostelWhatsAppDevice.tsx';

const groups = [
  { key: 'cleaning', label: 'Room cleaning' },
  { key: 'maintenance', label: 'Maintenance' },
] as const;
type Group = typeof groups[number]['key'];
type GroupStatus = { status: 'member' | 'not_member' | 'unavailable'; inviteUrl: string | null };
type Verification = Record<Group, GroupStatus> & { phone: string };

export function HostelWhatsAppVerification({ session }: { session: StoredSession }) {
  const savedPhone = session.user.phone ?? '';
  const [verification, setVerification] = useState<Verification>();
  const [checking, setChecking] = useState(false);
  const [gettingInvite, setGettingInvite] = useState<Group>();
  const [inviteError, setInviteError] = useState<{ group: Group; message: string }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const recheckOnReturn = useRef(false);
  const phone = normalizeHostelWhatsAppPhone(savedPhone);
  const busy = checking || Boolean(gettingInvite);
  const currentVerification = verification?.phone === phone ? verification : undefined;

  const checkAfterJoin = useEffectEvent(() => {
    if (!recheckOnReturn.current || document.visibilityState === 'hidden' || active.current) return;
    recheckOnReturn.current = false;
    void verify();
  });

  useEffect(() => {
    const onReturn = () => checkAfterJoin();
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      active.current?.abort();
    };
  }, []);

  async function verify() {
    if (active.current) return;
    if (!hostelWhatsAppPhonePattern.test(phone)) {
      setError('Enter a valid WhatsApp number with its country code.');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    recheckOnReturn.current = false;
    setChecking(true);
    setError('');
    setNotice('');
    setInviteError(undefined);
    setVerification(undefined);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]);
      const result = await apiRequest<Verification>('/api/v1/hostel/verify-whatsapp', {
        method: 'POST',
        signal,
      });
      const latestSession = getStoredSession();
      if (controller.signal.aborted || latestSession?.user.id !== session.user.id) return;
      setVerification(result);
    } catch (failure) {
      if (!controller.signal.aborted) setError(dashboardError(failure, 'WhatsApp verification is unavailable. Try again in a moment.'));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  async function getInvite(group: Group) {
    if (active.current || !currentVerification) return;
    const controller = new AbortController();
    active.current = controller;
    setGettingInvite(group);
    setInviteError(undefined);
    try {
      const { inviteUrl } = await apiRequest<{ inviteUrl: string }>(`/api/v1/hostel/groups/${group}/join-link`, {
        method: 'POST',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]),
      });
      if (!controller.signal.aborted) {
        setVerification(current => current?.phone === phone
          ? { ...current, [group]: { ...current[group], inviteUrl } }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setInviteError({ group, message: dashboardError(failure, 'Could not get a group invite. Try again later.') });
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setGettingInvite(undefined);
    }
  }

  return (
    <section className="dash-card dash-form" aria-labelledby="hostel-whatsapp-title">
      <header className="dash-row">
        <MessageCircle aria-hidden="true" />
        <h2 id="hostel-whatsapp-title">Verify WhatsApp</h2>
      </header>
      {notice && <p role="status" className="dash-meta">{notice}</p>}
      {error && <p role="alert" className="dash-feedback dash-error">{error}</p>}
      <div aria-live="polite" aria-atomic="true">
        {currentVerification && <div className="dash-form-fields">
          {groups.map(({ key, label }) => {
            const group = currentVerification[key];
            return (
              <div key={key} className="dash-form">
                <div className="dash-row">
                  <strong>{label}</strong>
                  <span className={'dash-chip ' + (group.status === 'member' ? 'dash-chip-good' : 'dash-chip-warn')}>
                    {group.status === 'member' ? 'Verified' : group.status === 'not_member' ? 'Join required' : 'Check unavailable'}
                  </span>
                </div>
                {group.status !== 'member' && (group.inviteUrl ? (
                  <a className="dash-button justify-self-start" href={group.inviteUrl} target="_blank" rel="noreferrer" onClick={() => {
                    recheckOnReturn.current = true;
                    setNotice('Join with your saved number, then return here to verify membership.');
                  }}>
                    Join WhatsApp group <ExternalLink aria-hidden="true" />
                    <span className="sr-only"> for {label}</span>
                  </a>
                ) : (
                  <button type="button" className="dash-button justify-self-start" disabled={busy} onClick={() => void getInvite(key)}>
                    {gettingInvite === key ? 'Getting invite...' : 'Get invite link'}
                    <span className="sr-only"> for {label}</span>
                  </button>
                ))}
                {inviteError?.group === key && <p className="dash-error" role="alert">{inviteError.message}</p>}
              </div>
            );
          })}
        </div>}
      </div>
      <HostelWhatsAppDevice inline onVerify={() => void verify()} verifyBusy={busy} verifyLabel={
        checking ? 'Checking membership...' : currentVerification ? 'Check again' : 'Verify WhatsApp'
      } />
    </section>
  );
}
