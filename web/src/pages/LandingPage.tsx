import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import { LandingNav } from '../components/landing/LandingNav.tsx';
import { FluidGrid } from '../components/landing/FluidGrid.tsx';
import { PixelShape } from '../components/landing/PixelShape.tsx';
import './landing.css';
import { LateHourSection } from './LateHourSection.tsx';
import { apiRequest } from '../lib/api.ts';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';
import { isDashboardPreview } from '../lib/dashboard-preview.ts';

export function LandingPage() {
  const { hash } = useLocation();
  const preview = isDashboardPreview();
  const showReviewDashboard = preview && hash === '#late-hour-request';
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest('/api/v1/dining/messes')
      .then(() => {
        if (active) setApiConnected(true);
      })
      .catch(() => {
        if (active) setApiConnected(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const connection = preview ? 'Preview data' : apiConnected === null ? 'Connecting…' : apiConnected ? 'API Connected' : 'Preview Mode';
  const rows = [
    {
      label: 'NS Autofill',
      value: 'Scan notice photos & auto-fill VTOP forms',
      to: '/dashboard/ns-autofill',
    },
    {
      label: 'VTOP & Events',
      value: 'Live timetable sync & 1-click event signup',
      to: '/dashboard/events',
    },
    {
      label: 'Chota Dhobi',
      value: 'Live wash balance, orders & instant QR codes',
      to: '/dashboard/services',
    },
  ];

  return (
    <div className={preview ? 'vitsy landing-review' : 'vitsy'}>
      <FluidGrid />
      {!showReviewDashboard && <>
        <a className="landing-skip" href="#main-content">Skip to main content</a>
        <div className="landing-stage">
          <header className="landing-header">
            <LandingNav />
            <Link className="profile-link" to="/login" aria-label="Student account">
              <img src="/landing/profile.png" alt="" />
            </Link>
          </header>

          <main id="main-content">
            <section className="brand-panel" aria-labelledby="vitsy-title">
              <PixelShape kind="brand" />
              <h1 id="vitsy-title">VITSY</h1>
              <p>VIT made easy</p>
            </section>

            <section className="status-panel" aria-labelledby="live-title">
              <PixelShape kind="status" />
              <div className="status-heading">
                <span className="status-light" aria-hidden="true" title={connection} />
                <h2 id="live-title">Campus Map &amp; Live Status</h2>
                <span className="sr-only" role="status">{connection}</span>
              </div>
              <div className="landing-map">
                <a href={CAMPUS_MAP_URL} target="_blank" rel="noopener noreferrer" aria-label="Open interactive campus map in new tab">VIT Map- Vellore Campus</a>
                <Link className="launch-map" to="/dashboard/navigation">Launch Embedded Navigation Map →</Link>
              </div>
              {rows.map(({ label, value, to }, index) =>
                <Link key={label} className={`live-row row-${index + 1}`} to={to}>
                  <span>{label}</span>{value && <small title={value}>{value}</small>}
                </Link>
              )}
            </section>
            <DominoRun color="yellow" />
            <DominoRun color="orange" />
          </main>
        </div>
      </>}
      {(!preview || showReviewDashboard) && <LateHourSection review={preview} />}
    </div>
  );
}
