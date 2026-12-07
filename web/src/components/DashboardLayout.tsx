import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  CalendarDays,
  Car,
  Compass,
  LayoutGrid,
  LogOut,
  Menu,
  PackageSearch,
  UserCheck,
  UtensilsCrossed,
  WashingMachine,
  X,
} from 'lucide-react';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import { getStoredSession, saveStoredSession } from '../lib/api.ts';

const NAV_ICONS: Record<string, typeof Compass> = {
  navigation: Compass,
  overview: LayoutGrid,
  dining: UtensilsCrossed,
  academics: BookOpen,
  utilities: PackageSearch,
  transport: Car,
  events: CalendarDays,
  services: WashingMachine,
  notifications: Bell,
};

interface DashboardLayoutProps {
  children: ReactNode;
  /** When true, allocates 100% remaining viewport height for full-bleed map embedding. */
  fullBleed?: boolean;
  onMobileMenuController?: (openFn: () => void) => void;
}

export function DashboardLayout({
  children,
  fullBleed = false,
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

  function handleSignOut() {
    saveStoredSession(null);
    setSession(null);
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#1a1714] border-r border-[#3d342b]">
      <div className="flex h-14 items-center justify-between border-b border-[#3d342b] px-4">
        <Link
          to="/"
          className="flex cursor-pointer items-center gap-2.5 text-[#f3ece3] transition-opacity hover:opacity-90"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#5a4d40] bg-[#241f1a] text-[#d9772c]">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-sm font-bold tracking-tight">VIT Campus Hub</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-[#3d342b] text-[#c4b6a6] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Dashboard navigation" className="flex-1 space-y-1 overflow-y-auto p-3">
        {DASHBOARD_NAV_ITEMS.map((item) => {
          const Icon = NAV_ICONS[item.id] ?? LayoutGrid;
          const isNavigationItem = item.id === 'navigation';
          return (
            <NavLink
              key={item.id}
              to={item.to}
              end={item.to === '/dashboard'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => {
                const active = isActive || (isNavigationItem && isNavRoute);
                if (active) {
                  return 'flex cursor-pointer items-center justify-between rounded-md border border-[#d9772c]/70 bg-[#322b24] px-3 py-2 text-sm font-semibold text-[#f3ece3] transition-colors duration-150';
                }
                if (isNavigationItem) {
                  return 'flex cursor-pointer items-center justify-between rounded-md border border-[#3d342b] bg-[#241f1a] px-3 py-2 text-sm font-medium text-[#f3ece3] transition-colors duration-150 hover:border-[#d9772c]/60 hover:bg-[#322b24]';
                }
                return 'flex cursor-pointer items-center justify-between rounded-md border border-transparent px-3 py-2 text-sm font-medium text-[#c4b6a6] transition-colors duration-150 hover:bg-[#241f1a] hover:text-[#f3ece3]';
              }}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${isNavigationItem ? 'text-[#d9772c]' : ''}`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </span>
              {isNavigationItem && (
                <span className="rounded bg-[#382313] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#f5b47c]">
                  Map
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-[#3d342b] p-3">
        {session ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[#3d342b] bg-[#241f1a] px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#f3ece3]">
                {session.user.fullName}
              </p>
              <p className="truncate font-mono-tabular text-[11px] text-[#a69888]">
                {session.user.regNo ?? session.user.role}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-[#3d342b] text-[#c4b6a6] hover:bg-[#322b24] hover:text-[#f3ece3]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <Link
            to="/dashboard/notifications"
            onClick={() => setMobileOpen(false)}
            className="flex cursor-pointer items-center gap-2 rounded-md border border-[#3d342b] bg-[#241f1a] px-3 py-2 text-xs font-medium text-[#c4b6a6] transition-colors hover:bg-[#322b24] hover:text-[#f3ece3]"
          >
            <UserCheck className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
            <span>Sign in for personal actions</span>
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={`flex bg-[#1a1714] text-[#f3ece3] ${fullBleed ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
        }`}
    >
      <a
        href="#dashboard-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-[#f3ece3] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#1a1714]"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar rail */}
      <aside className="hidden w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-64 max-w-[80vw]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!fullBleed && (
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#3d342b] bg-[#1a1714]/95 px-4 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open dashboard menu"
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-[#3d342b] bg-[#241f1a] text-[#f3ece3] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <Link
                to="/"
                className="text-xs font-medium text-[#a69888] transition-colors hover:text-[#f3ece3]"
              >
                Home
              </Link>
              <span className="text-[#5a4d40]" aria-hidden="true">
                /
              </span>
              <span className="text-sm font-semibold text-[#f3ece3]">
                {DASHBOARD_NAV_ITEMS.find((i) => i.to === location.pathname)?.label ?? 'Dashboard'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/dashboard/navigation"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#f3ece3] px-3 text-xs font-semibold text-[#1a1714] transition-colors duration-150 hover:bg-[#e5d8c7]"
              >
                <Compass className="h-3.5 w-3.5 text-[#d9772c]" aria-hidden="true" />
                <span>Navigation</span>
              </Link>
            </div>
          </header>
        )}

        <main
          id="dashboard-main"
          className={
            fullBleed
              ? 'min-h-0 flex-1 overflow-hidden'
              : 'mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6'
          }
        >
          {fullBleed && (
            <div className="h-full">
              {typeof children === 'function' ? null : children}
            </div>
          )}
          {!fullBleed && children}
        </main>
      </div>
    </div>
  );
}
