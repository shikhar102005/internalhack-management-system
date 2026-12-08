import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  BedDouble,
  Bell,
  BookOpen,
  CalendarDays,
  Car,
  Compass,
  LayoutGrid,
  Menu,
  PackageSearch,
  UserCheck,
  UtensilsCrossed,
  WashingMachine,
  X,
} from 'lucide-react';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import { getStoredSession } from '../lib/api.ts';
import { FluidGrid } from './landing/FluidGrid.tsx';

const NAV_ICONS: Record<string, typeof Compass> = {
  navigation: Compass,
  overview: LayoutGrid,
  dining: UtensilsCrossed,
  academics: BookOpen,
  utilities: PackageSearch,
  transport: Car,
  events: CalendarDays,
  services: WashingMachine,
  hostel: BedDouble,
  notifications: Bell,
};

interface DashboardLayoutProps {
  children: ReactNode;
  /** When true, allocates 100% remaining viewport height for full-bleed map embedding. */
  fullBleed?: boolean;
  /** Optional page-specific buttons rendered inside the single uniform top bar. */
  topBarActions?: ReactNode;
  onMobileMenuController?: (openFn: () => void) => void;
}

export function DashboardLayout({
  children,
  fullBleed = false,
  topBarActions,
}: DashboardLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [session, setSession] = useState(() => getStoredSession());
  const location = useLocation();
  const isNavRoute =
    location.pathname === '/dashboard/navigation' || location.pathname === '/navigation';

  useEffect(() => {
    const syncAuth = () => setSession(getStoredSession());
    window.addEventListener('vit-auth-changed', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('vit-auth-changed', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  const currentNavLabel =
    isNavRoute
      ? 'Navigation'
      : DASHBOARD_NAV_ITEMS.find((i) => i.to === location.pathname)?.label ?? 'Dashboard';

  const sidebarContent = (
    <div className="flex h-full flex-col border-r-2 border-[#272730] bg-[#08080a]">
      <div className="flex h-14 items-center justify-between border-b-2 border-[#272730] px-4">
        <Link
          to="/"
          className="flex cursor-pointer items-center gap-2.5 text-white transition-opacity hover:opacity-90"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded border-2 border-white bg-[#2b6be0] text-white shadow-[0_2px_0_#172780]">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-lg leading-none text-white">VITSY</span>
            <span className="font-hand text-xs text-[#fdd633]">campus</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-[#3f3f4d] text-[#d4d4dc] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Dashboard navigation" className="flex-1 space-y-1 overflow-y-auto p-3">
        {DASHBOARD_NAV_ITEMS.map((item) => {
          const Icon = NAV_ICONS[item.id] ?? LayoutGrid;
          const isNavigationItem = item.id === 'navigation';
          const isHostelItem = item.id === 'hostel';
          return (
            <NavLink
              key={item.id}
              to={item.to}
              end={item.to === '/dashboard'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => {
                const active = isActive || (isNavigationItem && isNavRoute);
                if (active) {
                  return 'vitsy-btn flex cursor-pointer items-center justify-between rounded border-2 border-white bg-white px-3 py-2 text-sm font-bold text-black';
                }
                if (isNavigationItem) {
                  return 'vitsy-btn flex cursor-pointer items-center justify-between rounded border border-[#2b6be0] bg-[#0d1f3a] px-3 py-2 text-sm font-semibold text-white hover:bg-[#142d54]';
                }
                return 'vitsy-btn flex cursor-pointer items-center justify-between rounded border border-transparent px-3 py-2 text-sm font-medium text-[#d4d4dc] hover:border-[#272730] hover:bg-[#121218] hover:text-white';
              }}
            >
              {({ isActive }) => {
                const active = isActive || (isNavigationItem && isNavRoute);
                return (
                  <>
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active
                            ? 'text-[#2b6be0]'
                            : isNavigationItem
                              ? 'text-[#4ca1fe]'
                              : isHostelItem
                                ? 'text-[#55d89a]'
                                : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </span>
                    {isNavigationItem && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                          active ? 'bg-[#2b6be0] text-white' : 'bg-[#2b6be0]/25 text-[#90c7ff]'
                        }`}
                      >
                        3D
                      </span>
                    )}
                  </>
                );
              }}
            </NavLink>
          );
        })}
      </nav>

      {/* Person sign-in button: visible ONLY when NOT signed in */}
      {!session && (
        <div className="border-t-2 border-[#272730] p-3">
          <Link
            to="/login"
            onClick={() => setMobileOpen(false)}
            aria-label="Sign in"
            className="vitsy-btn flex cursor-pointer items-center gap-2 rounded border border-[#2b6be0]/60 bg-[#0d1f3a] px-3 py-2 text-xs font-semibold text-white hover:bg-[#142d54]"
          >
            <UserCheck className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <span>Sign in</span>
          </Link>
        </div>
      )}
    </div>
  );

  return (
    <div
      className={`relative isolate flex bg-black text-white ${
        fullBleed ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      <FluidGrid variant="dashboard" />

      <a
        href="#dashboard-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-black"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar rail */}
      <aside className="relative z-10 hidden w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="vitsy-enter relative z-10 h-full w-64 max-w-[80vw]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main workspace column with ONE uniform top bar on every page */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b-2 border-[#272730] bg-black/90 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open dashboard menu"
              className="vitsy-btn inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded border border-[#3f3f4d] bg-[#0c0c0f] text-white lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="vitsy-live-dot" aria-hidden="true" title="Live Campus Hub" />
            <Link
              to="/"
              className="font-hand text-base text-[#fdd633] transition-opacity hover:opacity-85"
            >
              Home
            </Link>
            <span className="text-[#3f3f4d]" aria-hidden="true">
              /
            </span>
            <span className="font-anton text-base tracking-wide text-white">
              {currentNavLabel}
            </span>
          </div>

          {topBarActions ? (
            <div className="flex items-center gap-2">{topBarActions}</div>
          ) : null}
        </header>

        <main
          id="dashboard-main"
          key={location.pathname}
          className={
            fullBleed
              ? 'min-h-0 flex-1 overflow-hidden'
              : 'vitsy-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6'
          }
        >
          {fullBleed ? (
            <div className="h-full">
              {typeof children === 'function' ? null : children}
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
