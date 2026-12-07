import { useEffect, useState } from 'react';
import { CalendarDays, Users } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type CampusEventRecord,
  type MeetupRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function EventsPage() {
  const [events, setEvents] = useState<CampusEventRecord[]>([]);
  const [meetups, setMeetups] = useState<MeetupRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const session = getStoredSession();

  async function refreshAll() {
    const [ev, mt] = await Promise.all([
      apiRequest<{ events: CampusEventRecord[] }>('/api/v1/events'),
      apiRequest<{ meetups: MeetupRecord[] }>('/api/v1/events/meetups'),
    ]);
    setEvents(ev.events);
    setMeetups(mt.meetups);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ events: CampusEventRecord[] }>('/api/v1/events'),
      apiRequest<{ meetups: MeetupRecord[] }>('/api/v1/events/meetups'),
    ])
      .then(([ev, mt]) => {
        if (!active) return;
        setEvents(ev.events);
        setMeetups(mt.meetups);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load events');
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleRegisterEvent(eventId: string) {
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/events/${eventId}/register`, { method: 'POST' });
      setNotice('Seat confirmed! Tier 1 confirmation alert added to your notification stream.');
      await refreshAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not register for event');
    }
  }

  async function handleJoinMeetup(meetupId: string) {
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/events/meetups/${meetupId}/join`, { method: 'POST' });
      setNotice('Joined meetup!');
      await refreshAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not join meetup');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#f3ece3]">Events, Clubs &amp; Meetups</h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Capacity-checked campus event RSVPs and student-organized outings.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-[#2f7b50] bg-[#1d3326] px-4 py-2.5 text-xs text-[#8fe2b0]">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#a7c6ff]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Campus Events</h2>
          </div>
          {events.map((ev) => (
            <article
              key={ev.id}
              className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#f3ece3]">{ev.title}</h3>
                  <p className="mt-1 text-[#a69888]">
                    {ev.venue} {ev.club ? `· ${ev.club.name}` : ''}
                  </p>
                </div>
                <StatusBadge label={`${ev.seatsRemaining}/${ev.capacity} left`} tone="accent" />
              </div>
              <p className="text-[#c4b6a6]">{ev.description}</p>
              <button
                type="button"
                disabled={!session || ev.seatsRemaining === 0}
                onClick={() => void handleRegisterEvent(ev.id)}
                className="inline-flex h-8 cursor-pointer items-center rounded bg-[#f3ece3] px-3 text-xs font-bold text-[#1a1714] hover:bg-[#e4d8c8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {session ? 'Confirm Seat' : 'Sign in to Register'}
              </button>
            </article>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Student Meetups</h2>
          </div>
          {meetups.map((mt) => (
            <article
              key={mt.id}
              className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#f3ece3]">{mt.title}</h3>
                  <p className="mt-1 text-[#a69888]">
                    {mt.location} · Host: {mt.creator.fullName}
                  </p>
                </div>
                <StatusBadge
                  label={`${mt._count.participants}/${mt.maxPeople} joined`}
                  tone="warn"
                />
              </div>
              {mt.notes && <p className="text-[#c4b6a6]">{mt.notes}</p>}
              <button
                type="button"
                disabled={!session || mt._count.participants >= mt.maxPeople}
                onClick={() => void handleJoinMeetup(mt.id)}
                className="inline-flex h-8 cursor-pointer items-center rounded border border-[#5a4d40] bg-[#1a1714] px-3 text-xs font-semibold text-[#f3ece3] hover:bg-[#322b24] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {session ? 'Join Meetup' : 'Sign in to Join'}
              </button>
            </article>
          ))}
        </section>
      </div>
    </div>
  );
}
