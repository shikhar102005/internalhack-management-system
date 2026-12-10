import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventsPage } from '../pages/EventsPage.tsx';
import { saveStoredSession } from '../lib/api.ts';

const club = {
  id: 'club1', name: 'Design Club', category: 'CREATIVE', description: 'Student designers',
  admin: { id: 'admin1', fullName: 'Test Admin' },
};

function renderEvents() {
  return render(<MemoryRouter><EventsPage /></MemoryRouter>);
}

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => saveStoredSession(null));

describe('Events & communities page', () => {
  it('refreshes the local VTOP feed and keeps the last events when sync needs sign-in', async () => {
    const entry = (title: string) => ({
      id: 'test-event', title, registrationUrl: 'https://untrusted.test/', studentName: 'Synthetic student name',
    });
    const feed = (title: string, hour: string) => ({ state: 'ready', snapshot: {
      source: 'VTOP', version: 1, capturedAt: `2026-12-09T${hour}:00:00Z`, events: [entry(title)],
    } });
    let response: object = { state: 'not-connected', snapshot: null };
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      json(input === '/__vitsy/vtop-events' ? response : {}));
    render(<MemoryRouter initialEntries={['/dashboard/events?view=vtop&preview=1']}><EventsPage /></MemoryRouter>);

    expect(screen.getByText('Sample data')).toBeInTheDocument();
    const sample = screen.getByRole('heading', { name: 'Robotics Open Lab' }).closest('article')!;
    const portal = within(sample).getByRole('link', { name: 'Open VTOP to register' });
    expect(portal).toHaveAttribute('href', 'https://vtop.vit.ac.in/vtop/login');
    expect(portal).toHaveAttribute('target', '_blank');

    response = feed('Synced event', '08');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh view' }));
    expect(await screen.findByRole('heading', { name: 'Synced event' })).toBeInTheDocument();
    expect(screen.getByText('Last synced')).toBeInTheDocument();
    expect(screen.queryByText('Synthetic student name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open VTOP to register' })).toHaveAttribute('href', 'https://vtop.vit.ac.in/vtop/login');

    response = feed('Rescheduled event', '09');
    fireEvent.focus(window);
    expect(await screen.findByRole('heading', { name: 'Rescheduled event' })).toBeInTheDocument();
    response = { state: 'needs-sign-in', snapshot: null };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh view' }));
    expect(await screen.findByText(/VTOP needs a new sign-in/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rescheduled event' })).toBeInTheDocument();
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
    expect(screen.getByText('Meetup created.')).toBeInTheDocument();
    expect(screen.getByText('Joined', { exact: true })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/v1/events/meetups', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"meetupAt":"2099-03-13T10:00:00.000Z"'),
    }));
  });

  it('asks confirmation inside VITSY and registers directly when the VTOP session is live', async () => {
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
    const prompt = screen.getByRole('group', { name: 'Confirm registration for Cloud Workshop' });
    expect(within(prompt).getByText(/do you want to register for/i)).toBeInTheDocument();
    fireEvent.click(within(prompt).getByRole('button', { name: 'Confirm registration' }));

    expect(await screen.findByText('Registered on VTOP.')).toBeInTheDocument();
    expect(screen.getByText('Registered', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/integration/vtop/events/register', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ eventId: 'EVT100', title: 'Cloud Workshop' }),
    }));
  });
});
