import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Clock3, MapPin, WashingMachine } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import { apiRequest, getStoredSession, type CampusFacilityRecord, type LaundryFacilityRecord } from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const tabs = [{ id: 'laundry', label: 'Laundry rooms' }, { id: 'directory', label: 'Campus directory' }] as const;
const categories = [['CAFE', 'Cafés'], ['SPORTS_COURT', 'Sports courts'], ['LIBRARY', 'Libraries'],
  ['GYM', 'Gyms'], ['ATM', 'ATMs'], ['MEDICAL', 'Medical']] as const;

export function ServicesPage() {
  const [view, setView] = useState<typeof tabs[number]['id']>('laundry');
  const [category, setCategory] = useState('');
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const laundry = useDashboardResource<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry');
  const directory = useDashboardResource<{ facilities: CampusFacilityRecord[] }>('/api/v1/services/directory' +
    (category ? '?category=' + encodeURIComponent(category) : ''));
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
    <DashboardPage title="Laundry & Directory" icon={WashingMachine} color="pink">
      <DashboardTabs tabs={tabs} selected={view} onSelect={setView} label="Campus services" />
      <div className="dash-panel">
        {feedback && <p className={`dash-feedback${feedback.error ? ' dash-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        {view === 'laundry' ? <DashboardPages items={laundry.data?.facilities ?? []} label="Laundry room" limit={2}
          empty={laundry.loading ? 'Loading laundry rooms…' : laundry.failed ? 'Laundry status is unavailable.' : 'No laundry rooms listed.'}
          renderItem={(room) => (
            <article className="dash-card" key={room.id}>
              <div className="dash-row dash-between"><h2>{room.name}</h2>
                <span className={`dash-chip ${room.availableMachines ? 'dash-chip-good' : 'dash-chip-warn'}`}>{room.availableMachines}/{room.totalMachines} free</span>
              </div>
              <p className="dash-meta">{room.blockCode} · {room.status.toLowerCase()} · {room.source.toLowerCase()} updates</p>
              {session ? <button className="dash-button" type="button" disabled={Boolean(pending)} onClick={() => void subscribe(room.id)}>Notify me</button> :
                <Link className="dash-link" to="/dashboard/notifications">Sign in for alerts</Link>}
            </article>
          )} /> : <>
          <div className="dash-row">
            <select className="dash-input" aria-label="Filter campus directory by category" value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="">All categories</option>
              {categories.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </div>
          <DashboardPages key={category} items={directory.data?.facilities ?? []} label="Directory" limit={2}
            empty={directory.loading ? 'Loading campus directory…' : directory.failed ? 'The campus directory is unavailable.' : 'No facilities found.'}
            renderItem={(place) => (
              <article className="dash-card" key={place.id}>
                <div className="dash-row dash-between">
                  <div className="dash-row"><Building2 aria-hidden="true" /><h2>{place.name}</h2></div>
                  <span className={`dash-chip ${place.isAvailable ? 'dash-chip-good' : 'dash-chip-warn'}`}>{place.isAvailable ? 'Open' : 'Closed'}</span>
                </div>
                <p className="dash-row"><MapPin aria-hidden="true" /> {place.locationText}</p>
                <p className="dash-row dash-meta"><Clock3 aria-hidden="true" /> {place.openHours}</p>
              </article>
            )} />
        </>}
      </div>
    </DashboardPage>
  );
}
