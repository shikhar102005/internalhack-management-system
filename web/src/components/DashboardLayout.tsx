import { Suspense, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, useLocation } from 'react-router-dom';
import { BedDouble, Bell, BookOpen, CalendarDays, Car, Clock, Compass, LayoutGrid, LogOut, MapPin, Menu, PackageSearch, PanelLeftClose, UserCheck, UtensilsCrossed, WashingMachine } from 'lucide-react';
import { DASHBOARD_NAV_ITEMS } from '../lib/constants.ts';
import { getStoredSession, hasValidVitSession, saveStoredSession } from '../lib/api.ts';
import { isDashboardPreview } from '../lib/dashboard-preview.ts';
import { RouteLoading } from './RouteLoading.tsx';
import { FluidGrid } from './landing/FluidGrid.tsx';
import { HostelDeliveryNotifier } from './HostelDeliveryNotifier.tsx';
import { PageLogButton } from './PageLog.tsx';
import { VtopSyncToast } from './VtopSyncToast.tsx';
import './dashboard.css';

const navIcons = {
  navigation: Compass, overview: LayoutGrid, dining: UtensilsCrossed, academics: BookOpen,
  utilities: PackageSearch, transport: Car, events: CalendarDays, services: WashingMachine,
  hostel: BedDouble, 'ns-autofill': Clock, notifications: Bell,
};

interface DashboardLayoutProps {
  children: ReactNode | ((menuToggle: ReactNode) => ReactNode);
  fullBleed?: boolean;
  logHistory?: ReactNode;
}

const drawerQuery = '(max-width: 1023px)';

function subscribeToDrawerBreakpoint(listener: () => void) {
  const media = window.matchMedia?.(drawerQuery);
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}

function isDrawerViewport() {
  return window.matchMedia?.(drawerQuery).matches ?? false;
}

export function DashboardLayout({ children, fullBleed = false, logHistory }: DashboardLayoutProps) {
  const [drawer, setDrawer] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [session, setSession] = useState(getStoredSession);
  const location = useLocation();
  const compact = useSyncExternalStore(subscribeToDrawerBreakpoint, isDrawerViewport, () => false);
  const open = compact ? drawer : sidebarOpen;
  const modalOpen = compact && open;
  const menuId = useId();
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const focusTarget = useRef<'open' | 'close' | 'main' | null>(null);
  const title = fullBleed ? 'Navigation' : DASHBOARD_NAV_ITEMS.find((item) => item.to === location.pathname)?.label ?? 'Dashboard';
  const mainId = fullBleed ? 'vit-map-frame' : 'dashboard-main';
  const preview = isDashboardPreview(location.search);
  const authenticated = hasValidVitSession(session);
  const authQuery = `${location.hash}${location.search}${typeof window !== 'undefined' ? window.location.hash + window.location.search : ''}`;
  const oauthCallback = location.pathname === '/dashboard/notifications' &&
    /(?:^|[?#&])(?:access_token|error|error_description)=/.test(authQuery);

  useEffect(() => {
    const sync = () => setSession(getStoredSession());
    window.addEventListener('vit-auth-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('vit-auth-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useLayoutEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target) {
      const element = target === 'open' ? openButton : target === 'close' ? closeButton : main;
      element.current?.focus({ preventScroll: true });
    }
  }, [open, location.pathname]);

  function toggleMenu(nextOpen: boolean, focus: 'open' | 'close' | 'main') {
    focusTarget.current = focus;
    if (compact) setDrawer(nextOpen);
    else setSidebarOpen(nextOpen);
  }

  function followMenuLink() {
    if (modalOpen) toggleMenu(false, 'main');
  }

  function handleMenuKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      toggleMenu(false, 'open');
      return;
    }
    if (!modalOpen || event.key !== 'Tab') return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? controls[controls.length - 1] : controls[0])?.focus();
    }
  }

  const menuToggle = (
    <button ref={openButton} className="dash-icon-button dash-menu-trigger" type="button" aria-label="Open dashboard menu"
      aria-controls={menuId} aria-expanded={open} onClick={() => toggleMenu(true, 'close')}><Menu aria-hidden="true" /></button>
  );

  if (!authenticated && !oauthCallback) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className={`dashboard-shell${fullBleed ? ' dashboard-map' : ''}${open ? ' dash-menu-open' : ''}`}>
      <HostelDeliveryNotifier />
      {!fullBleed && <FluidGrid />}
      <a href={'#' + mainId} className="dash-skip" inert={modalOpen}>Skip to {fullBleed ? 'campus map' : 'main content'}</a>
      <button className="dash-scrim" type="button" aria-label="Dismiss dashboard menu" tabIndex={-1} inert={!modalOpen}
        onClick={() => toggleMenu(false, 'open')} />
      <div className="dash-rail-frame">
        <aside id={menuId} className="dash-rail" inert={!open} role={modalOpen ? 'dialog' : undefined}
          aria-label="Dashboard menu" aria-modal={modalOpen || undefined} onKeyDown={handleMenuKeys}>
          <div className="dash-brand-row">
            <Link className="dash-brand" to="/" onClick={followMenuLink}>
              <Compass aria-hidden="true" /><span>VITSY</span>
            </Link>
            <button ref={closeButton} type="button" className="dash-icon-button" aria-label="Close dashboard menu"
              aria-controls={menuId} aria-expanded={open} onClick={() => toggleMenu(false, 'open')}><PanelLeftClose aria-hidden="true" /></button>
          </div>
          <nav className="dash-navigation" aria-label="Dashboard modules">
            {DASHBOARD_NAV_ITEMS.map((item) => {
              const Icon = navIcons[item.id as keyof typeof navIcons] ?? LayoutGrid;
              return (
                <NavLink key={item.id} to={item.to} end={item.id === 'overview'}
                  className={({ isActive }) => (isActive || (fullBleed && item.id === 'navigation')) ? 'dash-nav-current' : undefined}
                  onClick={followMenuLink}>
                  <Icon aria-hidden="true" /><span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
          <div className="dash-rail-art" aria-hidden="true">
            <div className="dash-rail-map"><span /><span /><div className="dash-rail-route"><MapPin /></div></div>
          </div>
          {(session || !preview) && <div className="dash-rail-footer">
            {session ? (
              <>
                <span className="dash-account" title={session.user.fullName}>{session.user.fullName}</span>
                <button type="button" className="dash-icon-button" aria-label="Sign out" onClick={() => saveStoredSession(null)}><LogOut aria-hidden="true" /></button>
              </>
            ) : <Link to="/login" onClick={followMenuLink}><UserCheck aria-hidden="true" /> Sign in</Link>}
          </div>}
        </aside>
      </div>
      <div className="dash-column" inert={modalOpen}>
        {!fullBleed && (
          <header className="dash-topbar">
            <div className="dash-topbar-left">
              {!open && menuToggle}
              <Link className="dash-home" to="/">Home</Link>
              <span aria-hidden="true" className="dash-divider">/</span>
              <span className="dash-current" aria-current="page">{title}</span>
            </div>
            <div className="dash-topbar-action">
              {preview && <span className="dash-preview-label">Preview data</span>}
              <Suspense fallback={<PageLogButton />}><PageLogButton history={logHistory} /></Suspense>
            </div>
          </header>
        )}
        <main ref={main} id={mainId} className={fullBleed ? 'dash-map-main' : 'dash-content'} tabIndex={-1}>
          <Suspense fallback={<RouteLoading />}>
            {typeof children === 'function' ? children(open ? null : menuToggle) : children}
          </Suspense>
        </main>
      </div>
      <VtopSyncToast />
    </div>
  );
}
