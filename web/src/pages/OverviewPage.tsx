import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Car, LayoutGrid, UtensilsCrossed, WashingMachine } from 'lucide-react';
import { DashboardPage } from '../components/DashboardPage.tsx';
import { useDashboardResource } from '../lib/dashboard-resource.ts';
import type { LaundryFacilityRecord, MeetupRecord, MessRecord } from '../lib/api.ts';

export function OverviewPage() {
  const dining = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const services = useDashboardResource<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry');
  const meetupsFeed = useDashboardResource<{ meetups: MeetupRecord[] }>('/api/v1/events/meetups');

  const mess = dining.data?.messes[0];
  const laundry = services.data?.facilities[0];
  const meetup = meetupsFeed.data?.meetups[0];
  const tiles = [
    { title: 'Mess queues', Icon: UtensilsCrossed, to: '/dashboard/dining', link: 'View dining',
      name: mess?.name, detail: mess ? `About ${mess.queue.estimatedWaitMinutes} min wait` : undefined,
      empty: dining.loading ? 'Loading queues…' : dining.failed ? 'Queue data is unavailable.' : 'No mess records loaded.' },
    { title: 'Laundry status', Icon: WashingMachine, to: '/dashboard/services', link: 'View laundry',
      name: laundry?.name, detail: laundry ? `${laundry.availableMachines} of ${laundry.totalMachines} machines free` : undefined,
      empty: services.loading ? 'Loading laundry…' : services.failed ? 'Laundry data is unavailable.' : 'No laundry rooms listed.' },
    { title: 'Student meetups', Icon: CalendarDays, to: '/dashboard/events?view=meetups', link: 'Browse meetups',
      name: meetup?.title, detail: meetup?.location,
      empty: meetupsFeed.loading ? 'Loading meetups…' : meetupsFeed.failed ? 'Meetups are unavailable.' : 'No upcoming meetups.' },
    { title: 'Cab fares', Icon: Car, to: '/dashboard/transport', link: 'Compare fares',
      name: 'Compare auto and cab fares', detail: 'Maya Call Taxi · Red Taxi · Rapido', empty: '' },
  ];

  return (
    <DashboardPage title="Campus overview" icon={LayoutGrid} color="yellow">
      <div className="dash-panel">
        <div className="dash-cards dash-overview">
          {tiles.map(({ title, Icon, to, link, name, detail, empty }) => (
            <section className="dash-card" key={to}>
              <header className="dash-row"><Icon aria-hidden="true" /><h2>{title}</h2></header>
              {name ? <p><strong>{name}</strong>{detail && <span className="dash-meta block">{detail}</span>}</p> : <p className="dash-meta">{empty}</p>}
              <Link to={to} className="dash-link dash-row">{link} <ArrowRight aria-hidden="true" /></Link>
            </section>
          ))}
        </div>
      </div>
    </DashboardPage>
  );
}
