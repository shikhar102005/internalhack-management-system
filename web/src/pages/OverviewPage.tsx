import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BedDouble,
  CalendarDays,
  Car,
  Compass,
  UtensilsCrossed,
  WashingMachine,
} from 'lucide-react';
import {
  apiRequest,
  type CampusEventRecord,
  type LaundryFacilityRecord,
  type MessRecord,
  type TransportRouteRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function OverviewPage() {
  const [messes, setMesses] = useState<MessRecord[]>([]);
  const [laundry, setLaundry] = useState<LaundryFacilityRecord[]>([]);
  const [events, setEvents] = useState<CampusEventRecord[]>([]);
  const [routes, setRoutes] = useState<TransportRouteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ messes: MessRecord[] }>('/api/v1/dining/messes'),
      apiRequest<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry'),
      apiRequest<{ events: CampusEventRecord[] }>('/api/v1/events'),
      apiRequest<{ routes: TransportRouteRecord[] }>('/api/v1/transport/routes'),
    ])
      .then(([m, l, e, r]) => {
        if (!active) return;
        setMesses(m.messes);
        setLaundry(l.facilities);
        setEvents(e.events);
        setRoutes(r.routes);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to reach API');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      {/* Primary Map Banner inside Dashboard — inspired by landing page cobalt CTA */}
      <section className="vitsy-stagger flex flex-col justify-between gap-4 rounded-lg border-2 border-white bg-[#2b6be0] p-5 text-white sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-3xl text-white">
            VIT Vellore Campus Dashboard
          </h1>
          <p className="max-w-[60ch] text-sm text-white/90">
            Open the live 3D campus navigation map or jump into dining, academics, hostel
            dispatch, VTOP events, and cab comparison.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/dashboard/hostel"
            className="vitsy-btn inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded border-2 border-black bg-[#55d89a] px-4 text-xs font-bold text-black hover:bg-[#67f5ae]"
          >
            <BedDouble className="h-4 w-4" aria-hidden="true" />
            <span>Hostel Desk</span>
          </Link>
          <Link
            to="/dashboard/navigation"
            className="vitsy-btn inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded border-2 border-black bg-white px-4 text-xs font-bold text-black hover:bg-[#e8e8ee]"
          >
            <Compass className="h-4 w-4 text-[#2b6be0]" aria-hidden="true" />
            <span>Open Navigation Map</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="vitsy-slide-down rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-3 text-xs text-[#ff9aa2]"
        >
          {error} — Start the Fastify API server (`npm run dev`) to view live Supabase data.
        </div>
      )}

      {/* Live Operational Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section
          className="vitsy-card vitsy-stagger rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          style={{ '--stagger': 1 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between border-b border-[#272730] pb-3">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
              <h2 className="font-anton text-base tracking-wide text-white">Mess Queue Estimates</h2>
            </div>
            <Link
              to="/dashboard/dining"
              className="text-xs font-medium text-[#4ca1fe] hover:underline"
            >
              View all
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="vitsy-skeleton h-16 rounded" />
            ) : messes.length === 0 ? (
              <p className="text-xs text-[#9e9eae]">No mess records loaded.</p>
            ) : (
              messes.map((mess) => (
                <div
                  key={mess.id}
                  className="flex items-center justify-between rounded border border-[#272730] bg-black px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white">{mess.name}</p>
                    <p className="text-[#9e9eae]">{mess.block}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[#d4d4dc]">
                      ~{mess.queue.estimatedWaitMinutes} min
                    </span>
                    <StatusBadge
                      label={mess.queue.crowdLevel}
                      tone={
                        mess.queue.crowdLevel === 'LOW'
                          ? 'good'
                          : mess.queue.crowdLevel === 'MEDIUM'
                            ? 'warn'
                            : 'danger'
                      }
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section
          className="vitsy-card vitsy-stagger rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          style={{ '--stagger': 2 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between border-b border-[#272730] pb-3">
            <div className="flex items-center gap-2">
              <WashingMachine className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
              <h2 className="font-anton text-base tracking-wide text-white">Laundry Machine Status</h2>
            </div>
            <Link
              to="/dashboard/services"
              className="text-xs font-medium text-[#4ca1fe] hover:underline"
            >
              View directory
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="vitsy-skeleton h-16 rounded" />
            ) : laundry.length === 0 ? (
              <p className="text-xs text-[#9e9eae]">No laundry facilities loaded.</p>
            ) : (
              laundry.map((fac) => (
                <div
                  key={fac.id}
                  className="flex items-center justify-between rounded border border-[#272730] bg-black px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white">{fac.name}</p>
                    <p className="font-mono-tabular text-[#9e9eae]">Source: {fac.source}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-white">
                      {fac.availableMachines}/{fac.totalMachines} free
                    </span>
                    <StatusBadge
                      label={fac.status}
                      tone={fac.status === 'AVAILABLE' ? 'good' : 'warn'}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section
          className="vitsy-card vitsy-stagger rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          style={{ '--stagger': 3 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between border-b border-[#272730] pb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
              <h2 className="font-anton text-base tracking-wide text-white">Upcoming Events</h2>
            </div>
            <Link
              to="/dashboard/events"
              className="text-xs font-medium text-[#4ca1fe] hover:underline"
            >
              Browse &amp; Sync VTOP
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="vitsy-skeleton h-16 rounded" />
            ) : events.length === 0 ? (
              <p className="text-xs text-[#9e9eae]">No upcoming events scheduled.</p>
            ) : (
              events.slice(0, 3).map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-3 rounded border border-[#272730] bg-black px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-white">{ev.title}</p>
                    <p className="truncate text-[#9e9eae]">{ev.venue}</p>
                  </div>
                  <StatusBadge label={`${ev.seatsRemaining} seats left`} tone="accent" />
                </div>
              ))
            )}
          </div>
        </section>

        <section
          className="vitsy-card vitsy-stagger rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          style={{ '--stagger': 4 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between border-b border-[#272730] pb-3">
            <div className="flex items-center gap-2">
              <Car className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
              <h2 className="font-anton text-base tracking-wide text-white">Campus Route Timetables</h2>
            </div>
            <Link
              to="/dashboard/transport"
              className="text-xs font-medium text-[#4ca1fe] hover:underline"
            >
              Compare cabs
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="vitsy-skeleton h-16 rounded" />
            ) : routes.length === 0 ? (
              <p className="text-xs text-[#9e9eae]">No routes loaded.</p>
            ) : (
              routes.map((route) => (
                <div
                  key={route.id}
                  className="rounded border border-[#272730] bg-black px-3.5 py-2.5 text-xs"
                >
                  <p className="font-semibold text-white">{route.name}</p>
                  <p className="mt-1 font-mono-tabular text-[#9e9eae]">
                    {route.scheduleTimes.join(' · ')}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
