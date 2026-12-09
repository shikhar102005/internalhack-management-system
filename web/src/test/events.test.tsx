import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventsPage } from '../pages/EventsPage.tsx';
import { saveStoredSession } from '../lib/api.ts';

const club = {
  id: 'club1', name: 'Design Club', category: 'CREATIVE', description: 'Student designers',
  admin: { id: 'admin1', fullName: 'Test Admin' },
};
const event = {
  id: 'evt1', title: 'Design sprint', description: 'A campus design challenge', venue: 'PRP',
  startsAt: '2099-03-13T09:00:00Z', endsAt: '2099-03-13T12:00:00Z', capacity: 40,
  registeredCount: 5, seatsRemaining: 35, club,
};

function renderEvents() {
  return render(<MemoryRouter><EventsPage /></MemoryRouter>);
}

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => saveStoredSession(null));

describe('Events & communities page', () => {
  it('shows sign-in and external registration paths and filters events from the club directory', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input === '/api/v1/events/clubs') return json({ clubs: [club] });
      if (input === '/api/v1/events/meetups') return json({ meetups: [] });
      return json({
        events: [event, {
          ...event, id: 'evt2', title: 'Open mic', club: null, isInternalRegistration: false,
          registrationUrl: 'https://example.test/open-mic',
        }],
      });
    });
    renderEvents();

    const internal = (await screen.findByRole('heading', { name: 'Design sprint', level: 2 })).closest('article')!;
    expect(within(internal).getByText('35 of 40 seats left')).toBeInTheDocument();
    expect(within(internal).getByRole('link', { name: 'Sign in to register' })).toHaveAttribute('href', '/login');
    const external = screen.getByRole('heading', { name: 'Open mic' }).closest('article')!;
    expect(within(external).getByRole('link', { name: 'Register externally' })).toHaveAttribute('href', 'https://example.test/open-mic');
    expect(within(external).queryByRole('link', { name: 'Sign in to register' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clubs & communities' }));
    expect(await screen.findByRole('heading', { name: club.name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View club events' }));
    expect(screen.getByRole('heading', { name: 'Design sprint', level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Open mic' })).toBeNull();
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

    expect(await screen.findByRole('heading', { name: 'Study circle' })).toBeInTheDocument();
    expect(screen.getByText('Meetup created.')).toBeInTheDocument();
    expect(screen.getByText('Joined', { exact: true })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/v1/events/meetups', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"meetupAt":"2099-03-13T10:00:00.000Z"'),
    }));
  });
});
