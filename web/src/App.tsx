import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { DashboardLayout } from './components/DashboardLayout.tsx';
import { PageLogProvider } from './components/PageLog.tsx';
import { AcademicsPage } from './pages/AcademicsPage.tsx';
import { DiningPage } from './pages/DiningPage.tsx';
import { EventsPage } from './pages/EventsPage.tsx';
import { HostelPage } from './pages/HostelPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { NavigationPage } from './pages/NavigationPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { NsAutofillPage, NsSubmissionHistory } from './pages/NsAutofillPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ServicesPage } from './pages/ServicesPage.tsx';
import { TransportPage } from './pages/TransportPage.tsx';
import { UtilitiesPage } from './pages/UtilitiesPage.tsx';

export function AppRoutes() {
  const { pathname } = useLocation();
  const page = pathname === '/navigation' ? '/dashboard/navigation' : pathname;
  return (
    <PageLogProvider page={page}>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />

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
