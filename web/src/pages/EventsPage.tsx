import { useEffect, useState } from 'react';
import { CalendarDays, Users } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type CampusEventRecord,
  type MeetupRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { VtopConnectPanel } from '../components/VtopConnectPanel.tsx';

export function EventsPage() {
  const [events, setEvents] = useState<CampusEventRecord[]>([]);
  const [meetups, setMeetups] = useState<MeetupRecord[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyEventId, setBusyEventId] = useState<string | null>(null);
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
    setBusyEventId(eventId);
    try {
      const res = await apiRequest<{ vtopSyncMessage?: string }>(
        `/api/v1/events/${eventId}/register`,
        { method: 'POST' }
      );
      setNotice(
        res.vtopSyncMessage ??
          'Seat confirmed! Tier 1 confirmation alert added to your notification stream.'
      );
      await refreshAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not register for event');
    } finally {
      setBusyEventId(null);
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
        <h1 className="font-display text-3xl text-white">Events, Clubs &amp; Meetups</h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Live VTOP-synced events, one-click portal registration, and student-organized outings.
        </p>
      </div>

      <VtopConnectPanel compact onSynced={() => void refreshAll()} />

      {error && (
        <div role="alert" className="vitsy-slide-down rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="vitsy-slide-down rounded border border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Campus Events</h2>
          </div>
          {events.map((ev, idx) => {
            const isVtop = ev.externalSource === 'VTOP' || ev.externalSource === 'VIT_EVENTS';
            return (
              <article
                key={ev.id}
                className="vitsy-card vitsy-stagger space-y-3 rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
                style={{ '--stagger': idx } as React.CSSProperties}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-white">{ev.title}</h3>
                      {isVtop && <StatusBadge label={`${ev.externalSource} LIVE`} tone="good" />}
                    </div>
                    <p className="mt-1 text-[#9e9eae]">
                      {ev.venue} {ev.club ? `· ${ev.club.name}` : ''}
                    </p>
                  </div>
                  <StatusBadge label={`${ev.seatsRemaining}/${ev.capacity} left`} tone="accent" />
                </div>
                <p className="text-[#d4d4dc]">{ev.description}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!session || ev.seatsRemaining === 0 || busyEventId === ev.id}
                    onClick={() => void handleRegisterEvent(ev.id)}
                    className={`vitsy-btn inline-flex h-8 cursor-pointer items-center rounded px-3.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50 ${
                      isVtop
                        ? 'bg-[#2b6be0] text-white hover:bg-[#235ac2]'
                        : 'bg-white text-black hover:bg-[#e8e8ee]'
                    }`}
                  >
                    {!session
                      ? 'Sign in to Register'
                      : busyEventId === ev.id
                        ? 'Registering…'
                        : isVtop
                          ? 'Register on VTOP'
                          : 'Confirm Seat'}
                  </button>
                </div>
              </article>
            );
          })}
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Student Meetups</h2>
          </div>
          {meetups.map((mt, idx) => (
            <article
              key={mt.id}
              className="vitsy-card vitsy-stagger space-y-3 rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
              style={{ '--stagger': idx } as React.CSSProperties}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">{mt.title}</h3>
                  <p className="mt-1 text-[#9e9eae]">
                    {mt.location} · Host: {mt.creator.fullName}
                  </p>
                </div>
                <StatusBadge
                  label={`${mt._count.participants}/${mt.maxPeople} joined`}
                  tone="warn"
                />
              </div>
              {mt.notes && <p className="text-[#d4d4dc]">{mt.notes}</p>}
              <button
                type="button"
                disabled={!session || mt._count.participants >= mt.maxPeople}
                onClick={() => void handleJoinMeetup(mt.id)}
                className="vitsy-btn inline-flex h-8 cursor-pointer items-center rounded border border-[#3f3f4d] bg-black px-3 text-xs font-semibold text-white hover:border-[#fdd633] disabled:cursor-not-allowed disabled:opacity-50"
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
