import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../lib/api.ts';
import { dashboardError } from './DashboardPage.tsx';

type Target = 'cleaning' | 'maintenance';
type GroupSetup = { ready: boolean; cleaningConfigured: boolean; maintenanceConfigured: boolean };
const groups = [
  { target: 'cleaning', label: 'Room cleaning' },
  { target: 'maintenance', label: 'Maintenance' },
] as const;

export function HostelWhatsAppGroups() {
  const [setup, setSetup] = useState<GroupSetup>();
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<Target>();
  const [inviteUrl, setInviteUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<GroupSetup>('/api/v1/hostel/admin/whatsapp-groups', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]),
    }).then(result => {
      if (!controller.signal.aborted) setSetup(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(dashboardError(failure, 'Could not load group setup.'));
    });
    return () => controller.abort();
  }, [revision]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/v1/hostel/groups/${editing}/invite`, {
        method: 'POST',
        body: JSON.stringify({ inviteUrl: inviteUrl.trim() }),
        signal: AbortSignal.timeout(38_000),
      });
      const name = groups.find(group => group.target === editing)?.label;
      setSetup(current => current && { ...current, [`${editing}Configured`]: true });
      setNotice(`${name} group linked.`);
      setEditing(undefined);
      setInviteUrl('');
    } catch (failure) {
      setError(dashboardError(failure, 'Could not link the group. Check the invite URL and sender connection.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dash-card dash-form" aria-labelledby="hostel-groups-title">
      <div className="dash-row dash-between">
        <h2 id="hostel-groups-title">Shared WhatsApp groups</h2>
        <button type="button" className="dash-button" disabled={saving} onClick={() => {
          setError('');
          setRevision(value => value + 1);
        }}>Refresh group status</button>
      </div>
      {!setup && !error && <p role="status">Checking group setup…</p>}
      {setup && !setup.ready && <p role="status">Connect the hostel WhatsApp sender before linking groups.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="dash-error" role="alert">{error}</p>}
      {setup && <div className="dash-form-fields">
        {groups.map(({ target, label }) => {
          const linked = setup[`${target}Configured`];
          return <div key={target} className="dash-form">
            <div className="dash-row">
              <strong>{label}</strong>
              <span className={`dash-chip ${linked ? 'dash-chip-good' : 'dash-chip-warn'}`}>{linked ? 'Linked' : 'Setup needed'}</span>
            </div>
            {editing === target || (!linked && !editing) ? (
              <form className="dash-form" onSubmit={event => {
                if (editing === target) void save(event);
                else event.preventDefault();
              }}>
                <label>{label} invite URL
                  <input type="url" placeholder="https://chat.whatsapp.com/…" required maxLength={256}
                    value={editing === target ? inviteUrl : ''} disabled={!setup.ready || saving}
                    onChange={event => { setEditing(target); setInviteUrl(event.target.value); }} />
                </label>
                <div className="dash-row">
                  <button type="submit" className="dash-button dash-primary" disabled={!setup.ready || saving || !inviteUrl.trim()}>
                    {saving ? 'Linking…' : 'Save group link'}
                  </button>
                  {linked && <button type="button" className="dash-button" disabled={saving} onClick={() => {
                    setEditing(undefined);
                    setInviteUrl('');
                  }}>Cancel</button>}
                </div>
              </form>
            ) : <button type="button" className="dash-button" disabled={saving} onClick={() => {
              setEditing(target);
              setInviteUrl('');
              setError('');
            }}>{linked ? 'Relink group' : 'Add invite URL'}<span className="sr-only"> for {label}</span></button>}
          </div>;
        })}
      </div>}
    </section>
  );
}
