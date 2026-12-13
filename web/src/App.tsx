import { Component, lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { DashboardLayout } from './components/DashboardLayout.tsx';
import { PageLogProvider } from './components/PageLog.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { RouteLoading } from './components/RouteLoading.tsx';

const AcademicsPage = lazy(() => import('./pages/AcademicsPage.tsx').then(m => ({ default: m.AcademicsPage })));
const DiningPage = lazy(() => import('./pages/DiningPage.tsx').then(m => ({ default: m.DiningPage })));
const EventsPage = lazy(() => import('./pages/EventsPage.tsx').then(m => ({ default: m.EventsPage })));
const HostelPage = lazy(() => import('./pages/HostelPage.tsx').then(m => ({ default: m.HostelPage })));
const HostelReconnectPage = lazy(() => import('./pages/HostelReconnectPage.tsx').then(m => ({ default: m.HostelReconnectPage })));
const LoginPage = lazy(() => import('./pages/LoginPage.tsx').then(m => ({ default: m.LoginPage })));
const NavigationPage = lazy(() => import('./pages/NavigationPage.tsx').then(m => ({ default: m.NavigationPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage.tsx').then(m => ({ default: m.NotificationsPage })));
const NsAutofillPage = lazy(() => import('./pages/NsAutofillPage.tsx').then(m => ({ default: m.NsAutofillPage })));
const NsSubmissionHistory = lazy(() => import('./pages/NsAutofillPage.tsx').then(m => ({ default: m.NsSubmissionHistory })));
const OverviewPage = lazy(() => import('./pages/OverviewPage.tsx').then(m => ({ default: m.OverviewPage })));
const ServicesPage = lazy(() => import('./pages/ServicesPage.tsx').then(m => ({ default: m.ServicesPage })));
const TransportPage = lazy(() => import('./pages/TransportPage.tsx').then(m => ({ default: m.TransportPage })));
const UtilitiesPage = lazy(() => import('./pages/UtilitiesPage.tsx').then(m => ({ default: m.UtilitiesPage })));

class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="p-6" role="alert">
        <h1>This page could not load</h1>
        <p>Reload to get the latest version, or return to the home page.</p>
        <button className="dash-button mr-3" type="button" onClick={() => window.location.reload()}>Reload page</button>
        <Link className="dash-button" to="/">Home</Link>
      </main>
    );
  }
}

export function AppRoutes() {
  const { pathname } = useLocation();
  const page = pathname === '/navigation' ? '/dashboard/navigation' : pathname;
  return (
    <PageLogProvider page={page}>
    <RouteErrorBoundary key={pathname}>
    <Suspense fallback={<RouteLoading standalone />}>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/hostel/reconnect" element={<HostelReconnectPage />} />

      {/* Both /navigation and /dashboard/navigation open the local campus map full-bleed */}
      <Route path="/navigation" element={<NavigationPage />} />
      <Route path="/dashboard/navigation" element={<NavigationPage />} />

      <Route
        path="/dashboard"
        element={
          <DashboardLayout>
            <OverviewPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/dining"
        element={
          <DashboardLayout>
            <DiningPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/academics"
        element={
          <DashboardLayout>
            <AcademicsPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/utilities"
        element={
          <DashboardLayout>
            <UtilitiesPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/transport"
        element={
          <DashboardLayout>
            <TransportPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/events"
        element={
          <DashboardLayout>
            <EventsPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/services"
        element={
          <DashboardLayout>
            <ServicesPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/hostel"
        element={
          <DashboardLayout>
            <HostelPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/ns-autofill"
        element={
          <DashboardLayout logHistory={<NsSubmissionHistory />}>
            <NsAutofillPage />
          </DashboardLayout>
        }
      />
      <Route
        path="/dashboard/notifications"
        element={
          <DashboardLayout>
            <NotificationsPage />
          </DashboardLayout>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </RouteErrorBoundary>
    </PageLogProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
