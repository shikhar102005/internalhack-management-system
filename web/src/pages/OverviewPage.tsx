import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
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
      {/* Primary Map Banner inside Dashboard */}
      <section className="flex flex-col justify-between gap-4 rounded-lg border border-[#5a4d40] bg-[#241f1a] p-5 sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-[#f3ece3]">VIT Vellore Campus Dashboard</h1>
          <p className="max-w-[60ch] text-sm text-[#c4b6a6]">
            Open the live 3D campus navigation map or jump into dining,
            academics, cab comparison, and campus services.
          </p>
        </div>
        <Link
          to="/dashboard/navigation"
          className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-md bg-[#f3ece3] px-4 text-xs font-bold text-[#1a1714] transition-colors duration-150 hover:bg-[#e5d8c8]"
        >
          <Compass className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
          <span>Open Navigation Map</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-[#9d433a] bg-[#381d1b] px-4 py-3 text-xs text-[#f49f96]"
        >
          {error} — Start the Fastify API server (`npm run dev`) to view live Supabase data.
        </div>
      )}

      {/* Live Operational Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5">
          <div className="flex items-center justify-between border-b border-[#3d342b] pb-3">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#f3ece3]">Mess Queue Estimates</h2>
            </div>
            <Link
              to="/dashboard/dining"
              className="text-xs font-medium text-[#a7c6ff] hover:underline"
            >
              View all
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="h-16 animate-pulse rounded bg-[#1a1714]" />
            ) : messes.length === 0 ? (
              <p className="text-xs text-[#a69888]">No mess records loaded.</p>
            ) : (
              messes.map((mess) => (
                <div
                  key={mess.id}
                  className="flex items-center justify-between rounded border border-[#3d342b] bg-[#1a1714] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#f3ece3]">{mess.name}</p>
                    <p className="text-[#a69888]">{mess.block}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[#c4b6a6]">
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

        <section className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5">
          <div className="flex items-center justify-between border-b border-[#3d342b] pb-3">
            <div className="flex items-center gap-2">
              <WashingMachine className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#f3ece3]">Laundry Machine Status</h2>
            </div>
            <Link
              to="/dashboard/services"
              className="text-xs font-medium text-[#a7c6ff] hover:underline"
            >
              View directory
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="h-16 animate-pulse rounded bg-[#1a1714]" />
            ) : laundry.length === 0 ? (
              <p className="text-xs text-[#a69888]">No laundry facilities loaded.</p>
            ) : (
              laundry.map((fac) => (
                <div
                  key={fac.id}
                  className="flex items-center justify-between rounded border border-[#3d342b] bg-[#1a1714] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#f3ece3]">{fac.name}</p>
                    <p className="font-mono-tabular text-[#a69888]">Source: {fac.source}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[#f3ece3]">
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

        <section className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5">
          <div className="flex items-center justify-between border-b border-[#3d342b] pb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#a7c6ff]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#f3ece3]">Upcoming Events</h2>
            </div>
            <Link
              to="/dashboard/events"
              className="text-xs font-medium text-[#a7c6ff] hover:underline"
            >
              Browse events
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="h-16 animate-pulse rounded bg-[#1a1714]" />
            ) : events.length === 0 ? (
              <p className="text-xs text-[#a69888]">No upcoming events scheduled.</p>
            ) : (
              events.slice(0, 3).map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-3 rounded border border-[#3d342b] bg-[#1a1714] px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#f3ece3]">{ev.title}</p>
                    <p className="truncate text-[#a69888]">{ev.venue}</p>
                  </div>
                  <StatusBadge label={`${ev.seatsRemaining} seats left`} tone="accent" />
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5">
          <div className="flex items-center justify-between border-b border-[#3d342b] pb-3">
            <div className="flex items-center gap-2">
              <Car className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#f3ece3]">Campus Route Timetables</h2>
            </div>
            <Link
              to="/dashboard/transport"
              className="text-xs font-medium text-[#a7c6ff] hover:underline"
            >
              Compare cabs
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {loading ? (
              <div className="h-16 animate-pulse rounded bg-[#1a1714]" />
            ) : routes.length === 0 ? (
              <p className="text-xs text-[#a69888]">No routes loaded.</p>
            ) : (
              routes.map((route) => (
                <div
                  key={route.id}
                  className="rounded border border-[#3d342b] bg-[#1a1714] px-3.5 py-2.5 text-xs"
                >
                  <p className="font-semibold text-[#f3ece3]">{route.name}</p>
                  <p className="mt-1 font-mono-tabular text-[#a69888]">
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
