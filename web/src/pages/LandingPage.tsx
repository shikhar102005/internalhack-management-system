import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  Car,
  Compass,
  ExternalLink,
  MapPin,
  PackageSearch,
  UtensilsCrossed,
  WashingMachine,
} from 'lucide-react';
import {
  apiRequest,
  type CampusEventRecord,
  type LaundryFacilityRecord,
  type MessRecord,
} from '../lib/api.ts';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function LandingPage() {
  const [messes, setMesses] = useState<MessRecord[]>([]);
  const [laundry, setLaundry] = useState<LaundryFacilityRecord[]>([]);
  const [events, setEvents] = useState<CampusEventRecord[]>([]);
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ messes: MessRecord[] }>('/api/v1/dining/messes'),
      apiRequest<{ facilities: LaundryFacilityRecord[] }>('/api/v1/services/laundry'),
      apiRequest<{ events: CampusEventRecord[] }>('/api/v1/events'),
    ])
      .then(([m, l, e]) => {
        if (!active) return;
        setMesses(m.messes);
        setLaundry(l.facilities);
        setEvents(e.events);
        setApiConnected(true);
      })
      .catch(() => {
        if (active) setApiConnected(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#1a1714] text-[#f3ece3]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-[#f3ece3] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#1a1714]"
      >
        Skip to main content
      </a>

      {/* Header Navigation */}
      <header className="sticky top-0 z-40 border-b border-[#3d342b] bg-[#1a1714]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="flex cursor-pointer items-center gap-2.5 text-[#f3ece3]">
            <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#5a4d40] bg-[#241f1a] text-[#d9772c]">
              <Compass className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-base font-bold tracking-tight">VIT Campus Hub</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-6 text-sm text-[#c4b6a6] md:flex">
            <Link
              to="/dashboard/navigation"
              className="cursor-pointer transition-colors hover:text-[#f3ece3]"
            >
              Navigation
            </Link>
            <a
              href="#capabilities"
              className="cursor-pointer transition-colors hover:text-[#f3ece3]"
            >
              Modules
            </a>
            <Link
              to="/dashboard"
              className="cursor-pointer transition-colors hover:text-[#f3ece3]"
            >
              Dashboard
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              to="/dashboard"
              className="hidden h-9 cursor-pointer items-center rounded-md border border-[#3d342b] bg-[#241f1a] px-3.5 text-xs font-semibold text-[#f3ece3] transition-colors duration-150 hover:bg-[#322b24] sm:inline-flex"
            >
              Dashboard
            </Link>
            <Link
              to="/dashboard/navigation"
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-[#f3ece3] px-4 text-xs font-bold text-[#1a1714] transition-colors duration-150 hover:bg-[#e4d8c8]"
            >
              <Compass className="h-3.5 w-3.5 text-[#d9772c]" aria-hidden="true" />
              <span>Navigation</span>
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        {/* Hero Section */}
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 lg:pb-20 lg:pt-16">
          <div className="grid items-start gap-10 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-7">
              <h1 className="heading-balance text-4xl font-bold leading-[1.08] tracking-[-0.025em] text-[#f3ece3] sm:text-5xl">
                Every VIT Vellore service and classroom, anchored to one campus map.
              </h1>

              <p className="max-w-[65ch] text-base leading-relaxed text-[#c4b6a6] sm:text-lg">
                Find SJT and PRP rooms on the interactive 3D campus map, track mess queues and
                coordinate unused mess credits, match lost items automatically, and turn timetable
                gaps into study sessions.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/dashboard/navigation"
                  className="inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-md bg-[#f3ece3] px-5 text-sm font-bold text-[#1a1714] transition-colors duration-150 hover:bg-[#e5d9c9]"
                >
                  <Compass className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
                  <span>Open Navigation</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>

                <Link
                  to="/dashboard"
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border border-[#5a4d40] bg-[#241f1a] px-5 text-sm font-semibold text-[#f3ece3] transition-colors duration-150 hover:bg-[#322b24]"
                >
                  <span>Open Student Dashboard</span>
                </Link>
              </div>
            </div>

            {/* Live Campus Map Portal & Backend Pulse */}
            <div className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5 lg:col-span-5">
              <div className="flex items-center justify-between gap-2 border-b border-[#3d342b] pb-3.5">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-[#f3ece3]">
                    Campus Map &amp; Live Status
                  </h2>
                </div>
                <StatusBadge
                  label={
                    apiConnected === true
                      ? 'API Connected'
                      : apiConnected === false
                        ? 'Preview Mode'
                        : 'Connecting…'
                  }
                  tone={apiConnected ? 'good' : 'neutral'}
                />
              </div>

              <div className="mt-4 rounded-md border border-[#3d342b] bg-[#1a1714] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#f3ece3]">
                      VIT Map — Vellore Campus
                    </p>
                    <p className="mt-1 font-mono-tabular text-xs text-[#a69888]">
                      3D Model · Satellite · SJT / PRP / TT
                    </p>
                  </div>
                  <a
                    href={CAMPUS_MAP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open interactive campus map in new tab"
                    className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded border border-[#3d342b] bg-[#241f1a] text-[#c4b6a6] hover:text-[#f3ece3]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
                <Link
                  to="/dashboard/navigation"
                  className="mt-3.5 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded bg-[#2b6be0] px-3 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#2258bf]"
                >
                  <span>Launch Embedded Navigation Map</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              <div className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded border border-[#3d342b] bg-[#1a1714] px-3 py-2.5">
                  <span className="text-[#c4b6a6]">Mess Queue</span>
                  <span className="font-mono-tabular font-medium text-[#f3ece3]">
                    {messes[0]
                      ? `${messes[0].name}: ~${messes[0].queue.estimatedWaitMinutes}m (${messes[0].queue.crowdLevel})`
                      : 'Darling & Zenith live estimates'}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded border border-[#3d342b] bg-[#1a1714] px-3 py-2.5">
                  <span className="text-[#c4b6a6]">Laundry</span>
                  <span className="font-mono-tabular font-medium text-[#f3ece3]">
                    {laundry[0]
                      ? `${laundry[0].blockCode}: ${laundry[0].availableMachines}/${laundry[0].totalMachines} free`
                      : 'MH-Q & LH-G machine telemetry'}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded border border-[#3d342b] bg-[#1a1714] px-3 py-2.5">
                  <span className="text-[#c4b6a6]">Next Event</span>
                  <span className="truncate pl-3 font-mono-tabular font-medium text-[#f3ece3]">
                    {events[0] ? events[0].title : 'IEEE CS Showcase · PRP-214'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric Campus Modules Grid */}
        <section
          id="capabilities"
          className="border-t border-[#3d342b] bg-[#241f1a]/45 py-14 sm:py-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="heading-balance text-2xl font-bold tracking-tight text-[#f3ece3] sm:text-3xl">
                  Seven campus workflows, one account
                </h2>
                <p className="mt-2 max-w-[60ch] text-sm text-[#c4b6a6]">
                  Jump straight into the interactive campus map or any student workspace.
                </p>
              </div>
              <Link
                to="/dashboard/navigation"
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-[#5a4d40] bg-[#241f1a] px-3.5 text-xs font-semibold text-[#f3ece3] transition-colors hover:bg-[#322b24]"
              >
                <Compass className="h-3.5 w-3.5 text-[#d9772c]" aria-hidden="true" />
                <span>Navigation Dashboard</span>
              </Link>
            </div>

            <div className="grid gap-4 md:grid-cols-12">
              {/* Featured Wide Navigation Module */}
              <Link
                to="/dashboard/navigation"
                className="group flex cursor-pointer flex-col justify-between rounded-lg border border-[#5a4d40] bg-[#1a1714] p-6 transition-colors duration-150 hover:border-[#d9772c] md:col-span-7"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Compass className="h-5 w-5 text-[#d9772c]" aria-hidden="true" />
                    <StatusBadge label="3D Campus Map" tone="warn" />
                  </div>
                  <h3 className="text-xl font-bold text-[#f3ece3]">
                    Campus &amp; Building Navigation
                  </h3>
                  <p className="max-w-[58ch] text-sm leading-relaxed text-[#c4b6a6]">
                    Opens the full VIT Vellore 3D campus map directly inside the Navigation
                    dashboard—search SJT, PRP classrooms, hostels, gates, and messes, plus optional
                    accessible A* floor routing.
                  </p>
                </div>
                <div className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#f3ece3] group-hover:text-[#f5b47c]">
                  <span>Open Navigation Map</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              </Link>

              {/* Dining & Mess Credits */}
              <Link
                to="/dashboard/dining"
                className="group flex cursor-pointer flex-col justify-between rounded-lg border border-[#3d342b] bg-[#1a1714] p-6 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-5"
              >
                <div className="space-y-3">
                  <UtensilsCrossed className="h-5 w-5 text-[#3fa66b]" aria-hidden="true" />
                  <h3 className="text-lg font-bold text-[#f3ece3]">
                    Food, Queues &amp; Mess Credits
                  </h3>
                  <p className="text-sm leading-relaxed text-[#c4b6a6]">
                    Rolling staff-weighted wait times, daily menus, dish reviews, and watch alerts
                    with buyer-seller inquiry threads.
                  </p>
                </div>
                <div className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#c4b6a6] group-hover:text-[#f3ece3]">
                  <span>Explore Dining</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              </Link>

              {/* Academics */}
              <Link
                to="/dashboard/academics"
                className="group flex cursor-pointer flex-col justify-between rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-2.5">
                  <BookOpen className="h-5 w-5 text-[#a7c6ff]" aria-hidden="true" />
                  <h3 className="text-base font-bold text-[#f3ece3]">Academics &amp; Free Slots</h3>
                  <p className="text-sm text-[#c4b6a6]">
                    VTOP timetable sync, gap detection matched to study groups, and multi-faculty
                    shared notes.
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#c4b6a6] group-hover:text-[#f3ece3]">
                  <span>Open Academics</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </Link>

              {/* Utilities */}
              <Link
                to="/dashboard/utilities"
                className="group flex cursor-pointer flex-col justify-between rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-2.5">
                  <PackageSearch className="h-5 w-5 text-[#d9772c]" aria-hidden="true" />
                  <h3 className="text-base font-bold text-[#f3ece3]">
                    Lost &amp; Found + Marketplace
                  </h3>
                  <p className="text-sm text-[#c4b6a6]">
                    Trigram auto-matching alerting both reporters, student buy/sell listings, and
                    hackathon teammate posts.
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#c4b6a6] group-hover:text-[#f3ece3]">
                  <span>Open Utilities</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </Link>

              {/* Transport */}
              <Link
                to="/dashboard/transport"
                className="group flex cursor-pointer flex-col justify-between rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-2.5">
                  <Car className="h-5 w-5 text-[#3fa66b]" aria-hidden="true" />
                  <h3 className="text-base font-bold text-[#f3ece3]">Cab Fare Comparator</h3>
                  <p className="text-sm text-[#c4b6a6]">
                    Compare Uber, Ola, and Rapido estimates with booking deep-links and Katpadi
                    route timetables.
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#c4b6a6] group-hover:text-[#f3ece3]">
                  <span>Compare Cabs</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </Link>

              {/* Events & Laundry & Notifications */}
              <Link
                to="/dashboard/events"
                className="group flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-[#a7c6ff]" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-[#f3ece3]">Events &amp; Meetups</h3>
                  </div>
                  <p className="text-xs text-[#c4b6a6]">Club RSVPs and student outings</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#a69888] group-hover:text-[#f3ece3]" />
              </Link>

              <Link
                to="/dashboard/services"
                className="group flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <WashingMachine className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-[#f3ece3]">Laundry &amp; Directory</h3>
                  </div>
                  <p className="text-xs text-[#c4b6a6]">Machine availability &amp; campus hours</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#a69888] group-hover:text-[#f3ece3]" />
              </Link>

              <Link
                to="/dashboard/notifications"
                className="group flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#3d342b] bg-[#1a1714] p-5 transition-colors duration-150 hover:border-[#5a4d40] md:col-span-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-[#f3ece3]">2-Tier Smart Alerts</h3>
                  </div>
                  <p className="text-xs text-[#c4b6a6]">Active personal matches ranked first</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#a69888] group-hover:text-[#f3ece3]" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#3d342b] py-6 text-xs text-[#a69888]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <span>VIT Unified Campus Platform · IEEE CS Track 03</span>
          <div className="flex items-center gap-4">
            <Link to="/dashboard/navigation" className="hover:text-[#f3ece3]">
              Campus Map
            </Link>
            <a href="/docs" className="hover:text-[#f3ece3]">
              API Docs
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
