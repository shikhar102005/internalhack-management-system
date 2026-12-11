import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventsPage } from '../pages/EventsPage.tsx';
import { saveStoredSession } from '../lib/api.ts';
import { PageLogButton, PageLogProvider } from '../components/PageLog.tsx';

const club = {
  id: 'club1', name: 'Design Club', category: 'CREATIVE', description: 'Student designers',
  admin: { id: 'admin1', fullName: 'Test Admin' },
};

function renderEvents(path = '/dashboard/events') {
  return render(<MemoryRouter initialEntries={[path]}>
    <PageLogProvider page="/dashboard/events"><PageLogButton /><EventsPage /></PageLogProvider>
  </MemoryRouter>);
}

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => saveStoredSession(null));

describe('Events & communities page', () => {
  it('never fetches cached local VTOP events while signed out and refreshes authenticated feeds cleanly', async () => {
    const unauthFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({}));
    const unauthView = renderEvents();
    expect(screen.queryByRole('heading', { name: 'Robotics Open Lab' })).toBeNull();
    expect(unauthFetch.mock.calls.some(([url]) => String(url).includes('/__vitsy/vtop-events') || String(url).includes('/api/v1/integration/vtop/feeds'))).toBe(false);
    unauthView.unmount();

    saveStoredSession({
      accessToken: 'test-token', refreshToken: 'test-refresh',
      user: { id: 'host', vitEmail: 'test@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT' },
    });
    const entry = (title: string) => ({
      id: 'test-event', title, registrationUrl: 'https://untrusted.test/', studentName: 'Synthetic student name',
    });
    const feed = (title: string, hour: string) => ({ events: { state: 'ready', snapshot: {
      source: 'VTOP', version: 1, capturedAt: `2026-12-09T${hour}:00:00Z`, events: [{ id: 'incomplete' }, entry(title)],
    } } });
    let response: object = { events: { state: 'not-connected', snapshot: null } };
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      json(input === '/api/v1/integration/vtop/feeds' ? response : {}));
    renderEvents('/dashboard/events?view=vtop');

    response = feed('Synced event', '08');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh view' }));
    expect(await screen.findByRole('heading', { name: 'Synced event' })).toBeInTheDocument();
    expect(screen.queryByText('VTOP events last synced.')).not.toBeInTheDocument();
    expect(screen.queryByText('Synthetic student name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register on VTOP' })).toBeInTheDocument();

    response = feed('Rescheduled event', '09');
    fireEvent.focus(window);
    expect(await screen.findByRole('heading', { name: 'Rescheduled event' })).toBeInTheDocument();
    response = { events: { state: 'needs-sign-in', snapshot: {
      source: 'VTOP', version: 1, capturedAt: '2026-12-09T09:00:00Z', events: [entry('Rescheduled event')],
    } } };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh view' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText(/VTOP needs a new sign-in/)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getAllByText('VTOP events last synced.')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    expect(screen.getByRole('heading', { name: 'Rescheduled event' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open VTOP to register' })).toHaveAttribute('href', 'https://vtop.vit.ac.in/vtop/login');
    expect(fetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  });

  it('omits Campus events, defaults to VTOP events, and lists clubs without event cross-links', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input === '/api/v1/events/clubs') return json({ clubs: [club] });
      if (input === '/api/v1/events/meetups') return json({ meetups: [] });
      return json({ state: 'not-connected', snapshot: null });
    });
    renderEvents();

    expect(screen.queryByRole('button', { name: 'Campus events' })).toBeNull();
    expect(screen.getByRole('button', { name: 'VTOP events' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'Clubs & communities' }));
    expect(await screen.findByRole('heading', { name: club.name })).toBeInTheDocument();
    expect(screen.getByText('Lead: Test Admin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View club events' })).toBeNull();
  });

  it('creates a meetup in campus time and refreshes the feed even if another feed fails', async () => {
    saveStoredSession({
      accessToken: 'test-token', refreshToken: 'test-refresh',
      user: { id: 'host', vitEmail: 'test@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT' },
    });
    let meetup: object | undefined;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (input === '/api/v1/events/meetups') {
        if (init?.method === 'POST') {
          meetup = {
            ...JSON.parse(String(init.body)), id: 'mt1', creator: { id: 'host', fullName: 'Test Student' },
            _count: { participants: 1 }, hasJoined: true,
          };
          return json({ meetup }, 201);
        }
        return json({ meetups: meetup ? [meetup] : [] });
      }
      if (input === '/api/v1/events/clubs') return json({ clubs: [] });
      return json({ error: { message: 'Database unavailable' } }, 500);
    });
    renderEvents();
    fireEvent.click(screen.getByRole('button', { name: 'Student meetups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create meetup' }));
    const form = screen.getByRole('form', { name: 'Create a meetup' });
    fireEvent.change(within(form).getByLabelText('Meetup title'), { target: { value: 'Study circle' } });
    fireEvent.change(within(form).getByLabelText('Meeting place'), { target: { value: 'Central Library' } });
    fireEvent.change(within(form).getByLabelText('Date and time (IST)'), { target: { value: '2099-03-13T15:30' } });
    fireEvent.change(within(form).getByLabelText('Category'), { target: { value: 'STUDY' } });
    fireEvent.submit(form);

    expect(await screen.findByRole('heading', { name: 'Study circle', level: 2 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Meetup created.')).toBeInTheDocument();
    expect(screen.getByText('Joined', { exact: true })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/v1/events/meetups', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"meetupAt":"2099-03-13T10:00:00.000Z"'),
    }));
  });

  it('registers in one click when the VTOP session is live', async () => {
    saveStoredSession({
      accessToken: 'test-token', refreshToken: 'test-refresh',
      user: { id: 'host', vitEmail: 'test@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT' },
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input === '/api/v1/integration/vtop/feeds') {
        return json({
          events: {
            state: 'ready',
            snapshot: {
              source: 'VTOP', version: 1, capturedAt: '2026-12-10T08:00:00Z',
              events: [{ id: 'EVT100', title: 'Cloud Workshop', organizer: 'IEEE', venue: 'SJT', eventDate: null, eventTime: null, registrationDate: null }],
            },
          },
        });
      }
      if (input === '/api/v1/integration/vtop/events/register') {
        return json({ registered: true, alreadyRegistered: false, eventId: 'EVT100', title: 'Cloud Workshop', message: 'Registered on VTOP.' });
      }
      if (input === '/api/v1/events/clubs') return json({ clubs: [] });
      if (input === '/api/v1/events/meetups') return json({ meetups: [] });
      return json({});
    });

    renderEvents();
    expect(await screen.findByRole('heading', { name: 'Cloud Workshop' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open VTOP to register' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Register on VTOP' }));
    expect(screen.queryByRole('button', { name: 'Confirm registration' })).toBeNull();

    expect(await screen.findByText('Registered', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('Registered on VTOP.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(within(screen.getByRole('dialog')).getByText('Registered on VTOP.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/integration/vtop/events/register', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ eventId: 'EVT100', title: 'Cloud Workshop' }),
    }));
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/v1/integration/vtop/events/register')).toHaveLength(1);
  });
});
