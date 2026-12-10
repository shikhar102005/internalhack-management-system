import { useState } from 'react';
import { Link } from 'react-router-dom';
import { WashingMachine } from 'lucide-react';
import { DashboardPage, DashboardPages, dashboardError } from '../components/DashboardPage.tsx';
import { apiRequest, getStoredSession, type LaundryFacilityRecord } from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

export function ServicesPage() {
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const laundry = useDashboardResource<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry');
  const session = getStoredSession();

  async function subscribe(id: string) {
    setPending(id);
    setFeedback(undefined);
    try {
      await apiRequest(`/api/v1/services/laundry/${id}/subscribe`, { method: 'POST' });
      setFeedback({ text: 'You’ll receive an alert when a machine is free.' });
    } catch (error) {
      setFeedback({ text: dashboardError(error, 'Could not subscribe to laundry alerts.'), error: true });
    } finally {
      setPending('');
    }
  }

  return (
    <DashboardPage title="Laundry" icon={WashingMachine} color="pink">
      <div className="dash-panel">
        {feedback && <p className={`dash-feedback${feedback.error ? ' dash-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        <DashboardPages items={laundry.data?.facilities ?? []} label="Laundry room" limit={2}
          empty={laundry.loading ? 'Loading laundry rooms…' : laundry.failed ? 'Laundry status is unavailable.' : 'No laundry rooms listed.'}
          renderItem={(room) => (
            <article className="dash-card" key={room.id}>
              <div className="dash-row dash-between"><h2>{room.name}</h2>
                <span className={`dash-chip ${room.availableMachines ? 'dash-chip-good' : 'dash-chip-warn'}`}>{room.availableMachines}/{room.totalMachines} free</span>
              </div>
              <p className="dash-meta">{room.blockCode} · {room.status.toLowerCase()} · {room.source.toLowerCase()} updates</p>
              {session ? <button className="dash-button" type="button" disabled={Boolean(pending)} onClick={() => void subscribe(room.id)}>Notify me</button> :
                <Link className="dash-link" to="/login">Sign in for alerts</Link>}
            </article>
          )} />
      </div>
    </DashboardPage>
  );
}
