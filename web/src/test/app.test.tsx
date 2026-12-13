import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.tsx';
import { saveStoredSession } from '../lib/api.ts';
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
    if (url.includes('/api/v1/hostel/requests')) {
      return okJson({ requests: [] });
    }
    return okJson({});
  });
}

function signInVitStudent(vitEmail = 'aarav@vitstudent.ac.in') {
  saveStoredSession({
    accessToken: 'tok',
    refreshToken: 'ref',
    user: { id: 'u1', vitEmail, fullName: 'Aarav Sharma', role: 'STUDENT' },
  });
}

describe('VIT Campus Hub Navigation & Dashboard Integration', () => {
  beforeEach(() => {
    saveStoredSession(null);
    mockApiFetch();
  });

  afterEach(() => {
    saveStoredSession(null);
  });

  it('opens local campus map embedded directly when Navigation is clicked on the landing page by a signed-in VIT user', async () => {
    signInVitStudent();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: 'Log' })).toBeNull();
    const navTrigger = screen.getByRole('link', { name: /^open navigation$/i });
    fireEvent.click(navTrigger);

    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    expect(frame).toBeInTheDocument();
    expect(frame).toHaveAttribute('src', '/campus-map/index.html');
    expect(frame).toHaveAttribute('allow', expect.stringContaining('geolocation'));
  });

  it('opens local campus map when clicking Navigation from inside the dashboard', async () => {
    signInVitStudent();
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await screen.findByRole('heading', { name: /^welcome/i });
    expect(screen.getByRole('heading', { name: /^timetable$/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^hostel$/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^laundry$/i })).toBeInTheDocument();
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
    signInVitStudent();
    render(
      <MemoryRouter initialEntries={['/dashboard/navigation']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.queryByRole('heading', { name: /indoor floor a\* assist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /indoor a\* assist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Log$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /open in new tab/i })).not.toBeInTheDocument();
  });

  it('slides the campus map sidebar closed and restores keyboard focus when it reopens', async () => {
    signInVitStudent();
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

  it('blocks all dashboard features without a valid VIT email login and clears cached data on sign out', async () => {
    for (const path of ['/dashboard', '/dashboard/events', '/dashboard/academics', '/dashboard/notifications', '/navigation']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      );
      expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
      unmount();
    }

    // Reject non-VIT email sessions stored in localStorage
    localStorage.setItem('vit_campus_session', JSON.stringify({
      accessToken: 'tok', refreshToken: 'ref',
      user: { id: 'u-bad', vitEmail: 'outsider@gmail.com', fullName: 'Outsider', role: 'STUDENT' },
    }));
    const nonVit = render(
      <MemoryRouter initialEntries={['/dashboard/events']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
    expect(localStorage.getItem('vit_campus_session')).toBeNull();
    nonVit.unmount();

    // Signing out clears local/session caches and redirects out of the dashboard
    signInVitStudent();
    sessionStorage.setItem('vitsy-private-timetable:u1', 'abc');
    sessionStorage.setItem('vitsy-dashboard-preview', '1');
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    const signOutBtn = await screen.findByRole('button', { name: 'Sign out' });
    act(() => {
      fireEvent.click(signOutBtn);
    });
    expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
    expect(sessionStorage.getItem('vitsy-private-timetable:u1')).toBeNull();
    expect(sessionStorage.getItem('vitsy-dashboard-preview')).toBeNull();
  });

  it('includes Hostel in the dashboard sidebar and opens Hostel Cleaning & Maintenance', async () => {
    signInVitStudent();
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const hostelLink = await screen.findByRole('link', { name: /^hostel$/i });
    fireEvent.click(hostelLink);

    expect(
      await screen.findByRole('heading', { name: /hostel cleaning & maintenance/i })
    ).toBeInTheDocument();
  });

  it('syncs VTOP from Alerts and reads the same account feed in Events and Academics', async () => {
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

    let synced = false;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown) =>
        new Response(JSON.stringify(data), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      if (url.includes('/api/v1/notifications')) {
        return okJson({ notifications: [] });
      }
      if (url.includes('/api/v1/integration/vtop/status')) {
        return okJson({ connected: true, savedCredentials: true, portal: 'VTOP' });
      }
      if (url === '/api/v1/integration/vtop/sync-events' && init?.method === 'POST') {
        synced = true;
        return okJson({
          status: 'CONNECTED',
          message: String(init.body).includes('"syncTimetable":true')
            ? 'Timetable could not be refreshed.'
            : 'Events synced (1). Timetable cached for Current VTOP Semester (1 class slots — use Sync Timetable to refresh).',
        });
      }
      if (url === '/api/v1/integration/vtop/events/register') {
        return okJson({ registered: true, alreadyRegistered: false, eventId: 'event-1', title: 'Personal VTOP event', message: 'Registered on VTOP.' });
      }
      if (url === '/api/v1/integration/vtop/feeds' && synced) {
        const capture = { source: 'VTOP', version: 1, capturedAt: '2026-12-09T08:00:00Z' };
        return okJson({
          events: { state: 'ready', snapshot: { ...capture, events: [{ id: 'event-1', title: 'Personal VTOP event' }] } },
          timetable: { state: 'ready', snapshot: { ...capture, semester: 'Current VTOP Semester', slots: [
            { courseCode: 'BCSE302L', courseTitle: 'Database Systems', dayOfWeek: 1, startTime: '08:00', endTime: '08:50' },
          ] } },
        });
      }
      if (url === '/api/v1/events') return okJson({ events: [] });
      if (url === '/api/v1/events/clubs') return okJson({ clubs: [] });
      if (url === '/api/v1/events/meetups') return okJson({ meetups: [] });
      return okJson({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/notifications']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'VTOP Live Portal Connector' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open my VTOP timetable' }))
      .toHaveAttribute('href', '/dashboard/academics?view=timetable');
    expect(await screen.findByRole('link', { name: 'Open private VTOP events' }))
      .toHaveAttribute('href', '/dashboard/events?view=vtop');
    expect(screen.getByLabelText(/vtop username/i)).toHaveValue('23BCE1042');
    expect(screen.getByLabelText(/vtop password/i)).toHaveAttribute('type', 'password');
    expect(screen.getByRole('checkbox', { name: /save vtop credentials/i })).not.toBeChecked();
    expect(await screen.findByText('Credentials saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync Live Events' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Sync Timetable' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeEnabled();
    expect(screen.queryByRole('link', { name: /^sign in$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sync Live Events' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sync Live Events' })).toBeEnabled());
    expect(screen.queryByText(/events synced|timetable cached|sync complete/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sync Timetable' }));
    expect((await screen.findAllByText('Timetable could not be refreshed.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('link', { name: 'Open private VTOP events' }));
    expect(await screen.findByRole('heading', { name: 'Personal VTOP event' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open VTOP to register' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Register on VTOP' }));
    expect(screen.queryByRole('button', { name: 'Confirm registration' })).toBeNull();
    expect(await screen.findByText('Registered', { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    const logDialog = screen.getByRole('dialog', { name: 'Page log' });
    expect(await within(logDialog).findByText('Registered on VTOP.')).toBeInTheDocument();
    expect(within(logDialog).queryByText(/events synced .*timetable synced/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    fireEvent.click(screen.getByRole('link', { name: 'Sync in Alerts & Account' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Open my VTOP timetable' }));
    expect(await screen.findByText('Current VTOP Semester')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.filter(([url, init]) => url === '/api/v1/integration/vtop/feeds' &&
      new Headers(init?.headers).get('Authorization') === 'Bearer tok').length).toBeGreaterThanOrEqual(2);

    localStorage.removeItem('vit_campus_session');
  });

  it('restores an editable VTOP password field when starting a new login from CAPTCHA', async () => {
    localStorage.setItem('vit_campus_session', JSON.stringify({
      accessToken: 'tok', refreshToken: 'ref',
      user: { id: 'u1', vitEmail: 'student@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT', regNo: '23BCE1042' },
    }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => new Response(JSON.stringify(
      url === '/api/v1/integration/vtop/connect' ? { status: 'CAPTCHA_REQUIRED', challengeId: 'challenge-1' } :
        url === '/api/v1/integration/vtop/status' ? { connected: false, portal: 'VTOP' } : { notifications: [] },
    )));
    render(<MemoryRouter initialEntries={['/dashboard/notifications']}><AppRoutes /></MemoryRouter>);

    const password = await screen.findByLabelText('VTOP Password');
    expect(password).not.toHaveAttribute('readonly');
    fireEvent.change(password, { target: { value: 'test-password' } });
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(password).toHaveValue('test-password');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect VTOP & Sync' }));
    expect(await screen.findByLabelText('Enter Portal CAPTCHA')).toBeInTheDocument();
    expect(screen.queryByLabelText('VTOP Password')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start a new VTOP login' }));
    const newPassword = screen.getByLabelText('VTOP Password');
    expect(newPassword).not.toHaveAttribute('readonly');
    expect(newPassword).toHaveAttribute('type', 'password');
    expect(newPassword).toHaveValue('');
    fireEvent.change(newPassword, { target: { value: 'different-test-password' } });
    expect(newPassword).toHaveValue('different-test-password');
    localStorage.removeItem('vit_campus_session');
  });

  it('shows the CAPTCHA type 2 notice and portal action without opening timetable import', async () => {
    localStorage.setItem('vit_campus_session', JSON.stringify({
      accessToken: 'tok', refreshToken: 'ref',
      user: { id: 'u1', vitEmail: 'student@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT', regNo: '23BCE1042' },
    }));
    const legacyError = 'VTOP login blocked by Google reCAPTCHA (captchaType=2).';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/v1/integration/vtop/connect') {
        return Response.json({ error: { message: legacyError } }, { status: 503 });
      }
      if (url === '/api/v1/integration/vtop/status') return Response.json({ connected: false, portal: 'VTOP' });
      return Response.json({ notifications: [] });
    });
    render(<MemoryRouter initialEntries={['/dashboard/notifications']}><AppRoutes /></MemoryRouter>);

    fireEvent.change(await screen.findByLabelText('VTOP Password'), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect VTOP & Sync' }));
    expect(await screen.findByText(/VTOP requires Google reCAPTCHA \(captchaType=2\)/i)).toBeInTheDocument();
    expect(screen.getByText('Import from a signed-in VTOP tab').closest('details')).not.toHaveAttribute('open');
    expect(screen.getByLabelText('VTOP Password')).toHaveValue('');
    expect(screen.getByRole('link', { name: 'Open VTOP Student Portal' })).toHaveAttribute('href', 'https://vtop.vit.ac.in/vtop/open/page');
  });

  it('scans an NS notice on upload and submits the reviewed application in one click', async () => {
    localStorage.setItem('vit_campus_session', JSON.stringify({
      accessToken: 'tok', refreshToken: 'ref',
      user: { id: 'u1', vitEmail: 'student@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT' },
    }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
      if (url === '/api/v1/integration/vtop/status') {
        return ok({ connected: true, hasActiveSession: true, portal: 'VTOP' });
      }
      if (url === '/api/v1/integration/ns/scan') {
        return ok({ preview: {
          school: 'SCOPE', faculty: 'Dr. Test Faculty', venueType: 'ACADEMIC', academicBlock: 'Silver Jubilee Tower', venue: 'SJT-404',
          workRelatedTo: 'Clubs/Chapters Work', workCategory: 'Clubs and Chapters', briefDetail: 'Prepare materials for the club event.',
          fromDate: '2026-12-12', toDate: '2026-12-12', fromTime: '20:30', toTime: '23:30',
          rawText: 'Test notice', confidence: 'HIGH', scannerEngine: 'TESSERACT_OCR',
        } });
      }
      if (url === '/api/v1/integration/ns/fill') {
        return ok({ ok: true, status: 'SENT' });
      }
      if (String(url).startsWith('/api/v1/integration/forms/submissions')) {
        return ok({ submissions: [{
          id: 'ns-history-1', status: 'SENT', createdAt: '2026-12-12T10:00:00Z',
          template: { code: 'NS_LATE_HOUR' }, filledData: { workRelatedTo: 'Clubs and Chapters', faculty: 'History fixture' },
        }] });
      }
      return ok({ submissions: [] });
    });

    render(<MemoryRouter initialEntries={['/dashboard/ns-autofill']}><AppRoutes /></MemoryRouter>);
    expect(await screen.findByRole('option', { name: 'Class Room', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'MH-Dance Room' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Water Treatment Block' })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText(/notice image/i), {
      target: { files: [new File(['test-notice'], 'notice.png', { type: 'image/png' })] },
    });
    expect(await screen.findByDisplayValue('Dr. Test Faculty')).toBeInTheDocument();
    expect(screen.getByLabelText('Venue / Room')).toHaveValue('SJT-404');
    expect(screen.getByLabelText('Academic Block')).toHaveValue('Silver Jubilee Tower');
    expect(screen.getByLabelText('Work Related To')).toHaveValue('Clubs and Chapters');
    fireEvent.change(screen.getByLabelText('Venue / Room'), { target: { value: 'SJT-405' } });
    const apply = screen.getByRole('button', { name: 'Apply on VTOP' });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(screen.queryByText('Recent Autofill Submissions')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Recent Autofill Submissions')).toBeInTheDocument();
    expect(await screen.findByText('Sent to VTOP')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Activity messages'));
    expect(await screen.findByText('Late-hour application sent to VTOP.')).toBeInTheDocument();
    expect(apply).toBeDisabled();
    const requests = fetchSpy.mock.calls.filter(([url]) => url === '/api/v1/integration/ns/fill');
    expect(requests).toHaveLength(1);
    expect(JSON.parse(String(requests[0]?.[1]?.body))).toMatchObject({
      requestId: expect.any(String), submit: true, venue: 'SJT-405', academicBlock: 'Silver Jubilee Tower',
      workRelatedTo: 'Clubs and Chapters', fromTime: '20:30',
    });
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

    expect(await screen.findByRole('heading', { name: 'VTOP Live Portal Connector' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Signed in with Google.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('link', { name: 'Open private VTOP events' })).toBeInTheDocument();
    localStorage.removeItem('vit_campus_session');
    window.history.replaceState(null, '', '/');
  });

  it('asks for hostel block and room number once, saves it, and never asks again', async () => {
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
        },
      })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (url.includes('/api/v1/auth/me') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          hostelBlock: string;
          roomNumber: string;
          phone: string;
        };
        return okJson({
          user: {
            id: 'u1',
            vitEmail: 'aarav@vitstudent.ac.in',
            fullName: 'Aarav Sharma',
            role: 'STUDENT',
            hostelBlock: body.hostelBlock,
            roomNumber: body.roomNumber,
            phone: body.phone,
          },
        });
      }
      if (url.includes('/api/v1/auth/me')) {
        return okJson({
          user: {
            id: 'u1',
            vitEmail: 'aarav@vitstudent.ac.in',
            fullName: 'Aarav Sharma',
            role: 'STUDENT',
            hostelBlock: null,
            roomNumber: null,
            phone: null,
          },
        });
      }
      if (url.includes('/api/v1/hostel/requests')) {
        return okJson({ requests: [] });
      }
      return okJson({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/hostel']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: /one-time hostel room setup/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/hostel block/i), { target: { value: 'MH-Q' } });
    fireEvent.change(screen.getByLabelText(/room number/i), { target: { value: '412' } });
    fireEvent.change(screen.getByLabelText(/whatsapp phone number/i), {
      target: { value: '+91 9876543210' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save block & room$/i }));

    expect(await screen.findByText(/^MH-Q · Room 412$/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /one-time hostel room setup/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /request room cleaning/i })).not.toBeDisabled();

    localStorage.removeItem('vit_campus_session');
  });

  it('submits maintenance with an optional photo and also works without a photo', async () => {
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
          hostelBlock: 'MH-Q',
          roomNumber: '412',
          phone: '+91 9876543210',
        },
      })
    );

    const maintenanceBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (url.includes('/api/v1/auth/me')) {
        return okJson({
          user: { hostelBlock: 'MH-Q', roomNumber: '412', phone: '+91 9876543210' },
        });
      }
      if (url.includes('/api/v1/hostel/requests')) {
        return okJson({ requests: [] });
      }
      if (url.includes('/api/v1/utilities/storage/signed-upload')) {
        return okJson({
          path: 'hostel/u1/123-leak.png',
          signedUrl: 'https://storage.example/upload/123-leak.png',
        });
      }
      if (url.startsWith('https://storage.example/upload/')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/v1/hostel/maintenance')) {
        maintenanceBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return okJson(
          {
            request: {
              id: 'm1',
              type: 'MAINTENANCE',
              roomNumber: '412',
              deliveryStatus: 'PENDING',
            },
            deliveryStatus: 'PENDING',
          },
          201
        );
      }
      return okJson({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/hostel']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const descInput = await screen.findByLabelText(/maintenance issue description/i);
    fireEvent.change(descInput, { target: { value: 'Fan not working' } });
    fireEvent.click(screen.getByRole('button', { name: /submit maintenance ticket/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText(/maintenance ticket queued/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    expect(maintenanceBodies[0]).toEqual({
      requestId: expect.any(String),
      category: 'ELECTRICAL',
      description: 'Fan not working',
    });

    const fileInput = screen.getByLabelText(/choose maintenance photo from gallery/i);
    expect(screen.getByRole('button', { name: /take photo/i })).toBeInTheDocument();
    const file = new File(['png-bytes'], 'leak.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.change(descInput, { target: { value: 'Pipe leaking' } });
    fireEvent.click(screen.getByRole('button', { name: /submit maintenance ticket/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    await waitFor(() => expect(screen.getAllByText(/maintenance ticket queued/i)).toHaveLength(2));
    expect(maintenanceBodies[1]).toEqual({
      requestId: expect.any(String),
      category: 'ELECTRICAL',
      description: 'Pipe leaking',
      photoPath: 'hostel/u1/123-leak.png',
    });

    localStorage.removeItem('vit_campus_session');
  });

  it('supports Credit management without mess selector or Mess credits tab: one-time monthly total, manual deduction, and date-wise history', async () => {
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
        },
      })
    );

    let totalCredits = 0;
    let remainingCredits = 0;
    const logs: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const okJson = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (url.includes('/api/v1/dining/messes')) {
        return okJson({ messes: [] });
      }
      if (url.includes('/api/v1/dining/mess-credits/monthly-total') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { totalCredits: number };
        totalCredits = body.totalCredits;
        remainingCredits = body.totalCredits;
        return okJson({ totalCredits, remainingCredits, currentMonth: '2026-12' });
      }
      if (url.includes('/api/v1/dining/mess-credits/summary')) {
        return okJson({ totalCredits, remainingCredits, currentMonth: '2026-12', renewed: false });
      }
      if (url.includes('/api/v1/dining/mess-credits/usage/scan-bill')) {
        return okJson({
          rawText: 'Paneer Roll 80',
          items: ['Paneer Roll'],
          creditsUsed: null,
          creditsLeft: 1280,
          consumedDate: null,
          warnings: ['Credits used could not be confirmed. Check the printed total.'],
        });
      }
      if (url.includes('/api/v1/dining/mess-credits/usage') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          consumedDate: string;
          items: string[];
          creditsUsed: number;
          source: string;
        };
        remainingCredits -= body.creditsUsed;
        const entry = {
          id: `log-${logs.length + 1}`,
          consumedDate: body.consumedDate,
          items: body.items,
          creditsUsed: body.creditsUsed,
          remainingCredits,
          source: body.source,
        };
        logs.unshift(entry);
        return okJson(
          { log: entry, summary: { totalCredits, remainingCredits, currentMonth: '2026-12' } },
          201
        );
      }
      if (url.includes('/api/v1/dining/mess-credits/usage')) {
        return okJson({ logs });
      }
      return okJson({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/dining']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: /^mess credits$/i })).not.toBeInTheDocument();

    const manageTab = await screen.findByRole('button', { name: /^credit management$/i });
    fireEvent.click(manageTab);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText(/set total credits/i), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: /save total credits/i }));
    expect(await screen.findByText(/1500 \/ 1500 credits left/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/set total credits/i)).not.toBeInTheDocument();
    expect(screen.getByText(/auto-renews to 1500 on the 1st of every month/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add manually/i }));
    fireEvent.change(screen.getByLabelText(/consumption date/i), { target: { value: '2026-11-03' } });
    fireEvent.change(screen.getByLabelText(/credits used/i), { target: { value: '140' } });
    fireEvent.change(screen.getByLabelText(/items eaten/i), {
      target: { value: 'Masala Dosa, Cold Coffee, Idli' },
    });
    fireEvent.click(screen.getByRole('button', { name: /deduct & save entry/i }));

    expect(await screen.findByText(/1360 \/ 1500 credits left/i)).toBeInTheDocument();
    expect(screen.getByText(/Masala Dosa, Cold Coffee, Idli/i)).toBeInTheDocument();
    expect(screen.getByText(/-140 credits/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/credits used/i), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: /upload bill photo/i }));
    fireEvent.change(screen.getByLabelText(/upload paid mess bill photo/i), {
      target: { files: [new File(['synthetic receipt'], 'bill.png', { type: 'image/png' })] },
    });
    expect(await screen.findByRole('list', { name: 'Bill scan checks' })).toBeInTheDocument();
    expect(screen.getByLabelText(/items eaten/i)).toHaveValue('Paneer Roll');
    expect(screen.getByLabelText(/credits used/i)).toHaveValue(null);
    expect(screen.getByLabelText(/consumption date/i)).toHaveValue('');
    fireEvent.change(screen.getByLabelText(/credits used/i), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText(/consumption date/i), { target: { value: '2026-12-10' } });
    fireEvent.click(screen.getByRole('button', { name: /save & deduct credits/i }));
    expect(await screen.findByText(/1280 \/ 1500 credits left/i)).toBeInTheDocument();
    expect(screen.getByText('Bill Scan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    const diningLog = screen.getByRole('dialog', { name: 'Page log' });
    expect(within(diningLog).getByText(/bill scanned/i)).toBeInTheDocument();
    expect(within(diningLog).getByText(/deducted 80 credits/i)).toBeInTheDocument();

    localStorage.removeItem('vit_campus_session');
  });
});
