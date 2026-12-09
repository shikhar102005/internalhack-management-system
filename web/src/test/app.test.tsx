import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.tsx';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';

function mockApiFetch() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    const okJson = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.includes('/api/v1/navigation/config')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        embedMode: 'iframe',
        allowPermissions: ['geolocation', 'fullscreen'],
        features: ['3D Campus Model'],
      });
    }
    if (url.includes('/api/v1/navigation/buildings/PRP/floors')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        building: {
          id: 'b1',
          code: 'PRP',
          name: 'Pearl Research Park',
          floors: [
            {
              floorNumber: 0,
              label: 'Ground Floor',
              nodes: [
                { id: 'n1', code: 'PRP-MAIN-ENT', label: 'Main Entrance', type: 'ENTRANCE', x: 100, y: 400 },
                { id: 'n2', code: 'PRP-214', label: 'Classroom PRP-214', type: 'ROOM', x: 850, y: 280 },
              ],
            },
          ],
        },
      });
    }
    if (url.includes('/api/v1/navigation/buildings')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        buildings: [
          { id: 'b1', code: 'PRP', name: 'Pearl Research Park', floors: [] },
        ],
      });
    }
    if (url.includes('/api/v1/dining/messes')) {
      return okJson({ messes: [] });
    }
    if (url.includes('/api/v1/services/laundry')) {
      return okJson({ facilities: [] });
    }
    if (url.includes('/api/v1/events')) {
      return okJson({ events: [], meetups: [] });
    }
    if (url.includes('/api/v1/auth/config')) {
      return okJson({
        googleEnabled: true,
        restrictToVitDomains: true,
        allowedDomains: ['vitstudent.ac.in', 'vit.ac.in'],
      });
    }
    if (url.includes('/api/v1/transport/routes')) {
      return okJson({ routes: [] });
    }
    return okJson({});
  });
}

describe('VIT Campus Hub Navigation & Dashboard Integration', () => {
  beforeEach(() => {
    mockApiFetch();
  });

  it('opens local campus map embedded directly when Navigation is clicked on the landing page', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await screen.findByText('API Connected');
    const navTrigger = screen.getByRole('link', { name: /^open navigation$/i });
    fireEvent.click(navTrigger);

    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    expect(frame).toBeInTheDocument();
    expect(frame).toHaveAttribute('src', '/campus-map/index.html');
    expect(frame).toHaveAttribute('allow', expect.stringContaining('geolocation'));
  });

  it('opens local campus map when clicking Navigation from inside the dashboard', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await screen.findByText(/no mess records loaded/i);
    const navLink = screen.getAllByRole('link', { name: /^navigation/i })[0]!;
    fireEvent.click(navLink);

    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    expect(frame).toHaveAttribute('src', '/campus-map/index.html');
    expect(screen.queryByRole('link', { name: /open in new tab/i })).not.toBeInTheDocument();

    const sidebarLinks = screen.getAllByRole('link').map((l) => l.textContent?.trim());
    const overviewIdx = sidebarLinks.findIndex((t) => t === 'Overview');
    const navIdx = sidebarLinks.findIndex((t) => t === 'Navigation');
    expect(overviewIdx).toBeGreaterThan(-1);
    expect(navIdx).toBe(overviewIdx + 1);
  });

  it('keeps Navigation top bar clean without Indoor A* Assist or extra action buttons', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/navigation']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.queryByRole('heading', { name: /indoor floor a\* assist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /indoor a\* assist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /open in new tab/i })).not.toBeInTheDocument();
  });

  it('slides the campus map sidebar closed and restores keyboard focus when it reopens', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/navigation']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const sidebar = screen.getByRole('complementary', { name: 'Dashboard menu' });
    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    fireEvent.click(screen.getByRole('button', { name: 'Close dashboard menu' }));
    expect(sidebar).toHaveAttribute('inert');

    const opener = screen.getByRole('button', { name: 'Open dashboard menu' });
    expect(opener).toHaveFocus();
    fireEvent.click(opener);

    const closer = screen.getByRole('button', { name: 'Close dashboard menu' });
    expect(closer).toHaveFocus();
    expect(sidebar).not.toHaveAttribute('inert');
    fireEvent.keyDown(closer, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Open dashboard menu' })).toHaveFocus();
    expect(screen.getByTitle('VIT Map - Vellore campus')).toBe(frame);
  });

  it('redirects unauthenticated Alerts & Account visits directly to /login and shows Sign in button in sidebar', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/notifications']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeInTheDocument();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: /^sign in$/i })).toHaveAttribute('href', '/login');
  });

  it('includes a Hostel button in the dashboard that opens Hostel Cleaning & Maintenance', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const hostelBtn = await screen.findByRole('link', { name: /hostel desk/i });
    fireEvent.click(hostelBtn);

    expect(
      await screen.findByRole('heading', { name: /hostel cleaning & maintenance/i })
    ).toBeInTheDocument();
  });

  it('hides sidebar Sign in button and shows VTOP Credential Vault on Alerts & Account when logged in', async () => {
    localStorage.setItem(
      'vit_campus_session',
      JSON.stringify({
        accessToken: 'tok',
        refreshToken: 'ref',
        user: {
          id: 'u1',
          vitEmail: 'aarav@vitstudent.ac.in',
          fullName: 'Aarav Sharma',
          role: 'STUDENT',
          regNo: '23BCE1042',
        },
      })
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown) =>
        new Response(JSON.stringify(data), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      if (url.includes('/api/v1/integration/vtop/status')) {
        return okJson({
          connected: false,
          savedCredentials: false,
          vtopUsername: null,
          portal: 'VTOP',
          lastSyncedAt: null,
        });
      }
      if (url.includes('/api/v1/notifications')) {
        return okJson({ notifications: [] });
      }
      return okJson({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/notifications']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole('heading', { name: /vtop live portal connector/i })
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/permanently save vtop credentials/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^sign in$/i })).not.toBeInTheDocument();

    localStorage.removeItem('vit_campus_session');
  });

  it('completes OAuth #access_token sign-in cleanly even under React StrictMode', async () => {
    window.history.replaceState(null, '', '/dashboard/notifications#access_token=oauth-jwt&refresh_token=ref1');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown) =>
        new Response(JSON.stringify(data), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      if (url.includes('/api/v1/auth/session')) {
        return okJson({
          user: {
            id: 'u1',
            vitEmail: 'shikhar@vitstudent.ac.in',
            fullName: 'Shikhar Pandey',
            role: 'STUDENT',
            regNo: '23BCE1042',
          },
          session: { accessToken: 'oauth-jwt', refreshToken: 'ref1' },
        });
      }
      if (url.includes('/api/v1/integration/vtop/status')) {
        return okJson({
          connected: false,
          savedCredentials: false,
          vtopUsername: null,
          portal: 'VTOP',
          lastSyncedAt: null,
        });
      }
      if (url.includes('/api/v1/notifications')) {
        return okJson({ notifications: [] });
      }
      return okJson({});
    });

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/dashboard/notifications']}>
          <AppRoutes />
        </MemoryRouter>
      </StrictMode>
    );

    expect(await screen.findByText(/signed in with google as shikhar pandey/i)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /vtop live portal connector/i })).toBeInTheDocument();
    localStorage.removeItem('vit_campus_session');
    window.history.replaceState(null, '', '/');
  });
});
