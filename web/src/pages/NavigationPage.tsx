import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Compass, LayoutGrid, X } from 'lucide-react';
import { CampusMapEmbed } from '../components/CampusMapEmbed.tsx';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';

/**
 * Full-bleed Navigation Dashboard route.
 * Opens https://vit-map.vercel.app directly as the campus navigation workspace
 * while keeping quick access back to every dashboard module.
 */
export function NavigationPage() {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#1a1714] text-[#f3ece3]">
      <a
        href="#vit-map-frame"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-[#f3ece3] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#1a1714]"
      >
        Skip to campus map
      </a>

      {/* Desktop Dashboard Rail */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[#3d342b] bg-[#1a1714] lg:flex">
        <div className="flex h-11 items-center border-b border-[#3d342b] px-4">
          <Link
            to="/"
            className="flex cursor-pointer items-center gap-2 text-[#f3ece3] transition-opacity hover:opacity-90"
          >
            <Compass className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
            <span className="text-sm font-bold tracking-tight">VIT Campus Hub</span>
          </Link>
        </div>

        <nav aria-label="Dashboard modules" className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {DASHBOARD_NAV_ITEMS.map((item) => (
            <NavLink
              key={item.id}
              to={item.to}
              end={item.to === '/dashboard'}
              className={({ isActive }) =>
                `flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors duration-150 ${isActive || item.id === 'navigation'
                  ? 'border border-[#d9772c]/70 bg-[#322b24] font-semibold text-[#f3ece3]'
                  : 'border border-transparent text-[#c4b6a6] hover:bg-[#241f1a] hover:text-[#f3ece3]'
                }`
              }
            >
              <span>{item.label}</span>
              {item.id === 'navigation' && (
                <span className="rounded bg-[#382313] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#f5b47c]">
                  Live
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-[#3d342b] p-3">
          <Link
            to="/dashboard"
            className="flex cursor-pointer items-center gap-2 rounded-md border border-[#3d342b] bg-[#241f1a] px-3 py-2 text-xs font-medium text-[#c4b6a6] transition-colors hover:bg-[#322b24] hover:text-[#f3ece3]"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#d9772c]" aria-hidden="true" />
            <span>Back to Overview</span>
          </Link>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-64 flex-col border-r border-[#3d342b] bg-[#1a1714]">
            <div className="flex h-11 items-center justify-between border-b border-[#3d342b] px-4">
              <Link to="/" className="text-sm font-bold text-[#f3ece3]">
                VIT Campus Hub
              </Link>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-[#3d342b] text-[#c4b6a6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {DASHBOARD_NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.id}
                  to={item.to}
                  end={item.to === '/dashboard'}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    `block rounded-md px-3 py-2 text-sm font-medium ${isActive || item.id === 'navigation'
                      ? 'bg-[#322b24] font-semibold text-[#f3ece3]'
                      : 'text-[#c4b6a6] hover:bg-[#241f1a]'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Full-Bleed Embedded vit-map.vercel.app */}
      <main id="vit-map-frame" className="min-w-0 flex-1">
        <CampusMapEmbed showMenuTrigger onOpenMobileMenu={() => setDrawerOpen(true)} />
      </main>
    </div>
  );
}
