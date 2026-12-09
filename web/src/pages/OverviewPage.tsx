import { Link } from 'react-router-dom';
import { ArrowRight, BedDouble, CalendarDays, Car, Compass, LayoutGrid, UtensilsCrossed, WashingMachine } from 'lucide-react';
import { DashboardPage } from '../components/DashboardPage.tsx';
import { useDashboardResource } from '../lib/dashboard-resource.ts';
import type { CampusEventRecord, LaundryFacilityRecord, MessRecord, TransportRouteRecord } from '../lib/api.ts';

export function OverviewPage() {
  const dining = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const services = useDashboardResource<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry');
  const calendar = useDashboardResource<{ events: CampusEventRecord[] }>('/api/v1/events');
  const transport = useDashboardResource<{ routes: TransportRouteRecord[] }>('/api/v1/transport/routes');

  const mess = dining.data?.messes[0];
  const laundry = services.data?.facilities[0];
  const event = calendar.data?.events[0];
  const route = transport.data?.routes[0];
  const tiles = [
    { title: 'Mess queues', Icon: UtensilsCrossed, to: '/dashboard/dining', link: 'View dining',
      name: mess?.name, detail: mess ? `About ${mess.queue.estimatedWaitMinutes} min wait` : undefined,
      empty: dining.loading ? 'Loading queues…' : dining.failed ? 'Queue data is unavailable.' : 'No mess records loaded.' },
    { title: 'Laundry status', Icon: WashingMachine, to: '/dashboard/services', link: 'View laundry',
      name: laundry?.name, detail: laundry ? `${laundry.availableMachines} of ${laundry.totalMachines} machines free` : undefined,
      empty: services.loading ? 'Loading laundry…' : services.failed ? 'Laundry data is unavailable.' : 'No laundry rooms listed.' },
    { title: 'Upcoming events', Icon: CalendarDays, to: '/dashboard/events', link: 'Browse events',
      name: event?.title, detail: event?.venue,
      empty: calendar.loading ? 'Loading events…' : calendar.failed ? 'Events are unavailable.' : 'No upcoming events.' },
    { title: 'Campus transport', Icon: Car, to: '/dashboard/transport', link: 'View transport',
      name: route?.name, detail: route ? `${route.origin} → ${route.destination}` : undefined,
      empty: transport.loading ? 'Loading routes…' : transport.failed ? 'Routes are unavailable.' : 'No campus routes listed.' },
  ];

  return (
    <DashboardPage title="Campus overview" icon={LayoutGrid} color="yellow"
      action={
        <div className="dash-row">
          <Link to="/dashboard/hostel" className="dash-button"><BedDouble aria-hidden="true" /> Hostel desk</Link>
          <Link to="/dashboard/navigation" className="dash-button"><Compass aria-hidden="true" /> Open campus map</Link>
        </div>
      }>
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
