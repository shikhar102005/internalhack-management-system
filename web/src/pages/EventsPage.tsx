import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUpRight, CalendarDays, Clock3, MapPin, Search, Users, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardPages } from '../components/DashboardPage.tsx';
import { apiRequest, getStoredSession, type CampusEventRecord, type MeetupRecord } from '../lib/api.ts';
import { isDashboardPreview } from '../lib/dashboard-preview.ts';
import { EventForm, MeetupForm } from './events/CommunityForms.tsx';
import { meetupCategories, type ClubRecord } from './events/types.ts';
import { VtopEvents } from './events/VtopEvents.tsx';
import './events/events.css';

type Event = CampusEventRecord & { isRegistered?: boolean; isInternalRegistration?: boolean };
type Meetup = MeetupRecord & { hasJoined?: boolean };

type Feed<T> = { items: T[]; loading: boolean; failed: boolean; loadedAt?: number };
interface ActivityAction {
  key: string;
  path: string;
  success: string;
  body?: object;
  onSuccess?: () => void;
}
const emptyFeed = { items: [], loading: true, failed: false };
const api = '/api/v1/events';
const sections = [
  { id: 'events', label: 'Campus events' },
  { id: 'vtop', label: 'VTOP events' },
  { id: 'clubs', label: 'Clubs & communities' },
  { id: 'meetups', label: 'Student meetups' },
] as const;

const campusTimeZone = 'Asia/Kolkata';
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: campusTimeZone,
});
const clockFormat = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric', minute: '2-digit', timeZone: campusTimeZone,
});
const dayMonthFormat = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit', month: 'short', timeZone: campusTimeZone,
});

function timeRange(start: string, end?: string) {
  const startDate = new Date(start);
  const date = dateFormat.format(startDate);
  const time = clockFormat.format(startDate);
  if (!end) return `${date} · ${time} IST`;
  const endDate = new Date(end);
  const endTime = clockFormat.format(endDate);
  const endDay = dateFormat.format(endDate);
  return `${date} · ${time} – ${date === endDay ? '' : endDay + ' · '}${endTime} IST`;
}

function readableCategory(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function registrationLink(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function EventDate({ date }: { date: string }) {
  const parts = dayMonthFormat.formatToParts(new Date(date));
  return (
    <time className="events-date" dateTime={date}>
      <strong>{parts.find((part) => part.type === 'day')?.value}</strong>
      <span>{parts.find((part) => part.type === 'month')?.value}</span>
    </time>
  );
}

export function EventsPage() {
  const [params, setParams] = useSearchParams();
  const section = sections.find(({ id }) => id === params.get('view'))?.id ?? 'events';
  const clubId = params.get('club');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [session, setSession] = useState(getStoredSession);
  const [events, setEvents] = useState<Feed<Event>>(emptyFeed);
  const [clubs, setClubs] = useState<Feed<ClubRecord>>(emptyFeed);
  const [meetups, setMeetups] = useState<Feed<Meetup>>(emptyFeed);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [form, setForm] = useState<'publish' | 'meetup'>();
  const account = session?.accessToken;
  const canPublish = session?.user.role === 'ADMIN' || session?.user.role === 'CLUB_ADMIN';

  useEffect(() => {
    const syncSession = () => setSession(getStoredSession());
    window.addEventListener('vit-auth-changed', syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener('vit-auth-changed', syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function load<T>(path: string, select: (data: Record<string, T[]>) => T[], update: (feed: Feed<T>) => void) {
      void apiRequest<Record<string, T[]>>(path, { signal, token: account })
        .then((data) => {
          if (!signal.aborted) {
            update({ items: select(data) ?? [], loading: false, failed: false, loadedAt: Date.now() });
          }
        })
        .catch(() => {
          if (!signal.aborted) update({ items: [], loading: false, failed: true });
        });
    }
    load<Event>(api, (data) => data.events, setEvents);
    load<ClubRecord>(api + '/clubs', (data) => data.clubs, setClubs);
    load<Meetup>(api + '/meetups', (data) => data.meetups, setMeetups);
    return () => controller.abort();
  }, [account, version]);

  function changeSection(view: string, club?: string) {
    setQuery('');
    setCategory('');
    setForm(undefined);
    setNotice(undefined);
    setParams(club ? { club } : view === 'events' ? {} : { view });
  }

  function retry() {
    if (events.failed) setEvents(emptyFeed);
    if (clubs.failed) setClubs(emptyFeed);
    if (meetups.failed) setMeetups(emptyFeed);
    setVersion((previous) => previous + 1);
  }

  async function act({ key, path, success, body, onSuccess }: ActivityAction) {
    if (pending) return;
    setPending(key);
    setNotice(undefined);
    try {
      const response = await apiRequest<{ vtopSyncMessage?: string }>(path, {
        method: 'POST',
        body: body && JSON.stringify(body),
      });
      onSuccess?.();
      setForm(undefined);
      setNotice({ text: response.vtopSyncMessage ?? success });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setNotice({
        error: true,
        text: message && !message.includes('\n') ? message : 'That action could not be completed. Try again.',
      });
    } finally {
      setPending('');
      setVersion((previous) => previous + 1);
    }
  }

  function reserveSeat(eventId: string) {
    return act({
      key: eventId,
      path: `${api}/${eventId}/register`,
      success: 'Your seat is confirmed.',
      onSuccess: () => setEvents((feed) => ({
        ...feed,
        items: feed.items.map((event) => event.id === eventId ? { ...event, isRegistered: true } : event),
      })),
    });
  }

  function joinMeetup(meetupId: string) {
    return act({
      key: meetupId,
      path: `${api}/meetups/${meetupId}/join`,
      success: 'You joined the meetup.',
      onSuccess: () => setMeetups((feed) => ({
        ...feed,
        items: feed.items.map((meetup) => meetup.id === meetupId ? { ...meetup, hasJoined: true } : meetup),
      })),
    });
  }

  const featured = events.items.find((event) => Date.parse(event.startsAt) >= (events.loadedAt ?? 0));
  const currentFeed = { events, clubs, meetups }[section === 'vtop' ? 'events' : section];
  const activeClub = clubs.items.find((club) => club.id === clubId);
  const term = query.trim().toLowerCase();
  const matches = (...values: (string | null | undefined)[]) =>
    values.some((value) => value?.toLowerCase().includes(term));
  const visibleEvents = events.items.filter((event) =>
    (!clubId || event.club?.id === clubId) && matches(event.title, event.description, event.venue, event.club?.name));
  const visibleClubs = clubs.items.filter((club) => matches(club.name, club.category, club.description));
  const visibleMeetups = meetups.items.filter((meetup) =>
    (!category || meetup.category === category) && matches(meetup.title, meetup.location, meetup.notes, meetup.creator.fullName));
  const visible = { events: visibleEvents, clubs: visibleClubs, meetups: visibleMeetups }[section === 'vtop' ? 'events' : section];

  return (
    <div className="vitsy events-hub">
      <div className="events-stage">
        <header className="events-hero">
          <div className="events-hero-main">
            <h1>Events &amp; <br />Communities</h1>
            <p>Find what’s happening at VIT.</p>
          </div>
          <section className="events-hero-side" aria-labelledby="next-on-campus">
            <h2 id="next-on-campus"><CalendarDays aria-hidden="true" /> Next on campus</h2>
            {featured ? (
              <div className="events-hero-feature">
                <EventDate date={featured.startsAt} />
                <div>
                  <h3>{featured.title}</h3>
                  <p>{clockFormat.format(new Date(featured.startsAt))} IST · {featured.venue}</p>
                </div>
              </div>
            ) : (
              <p className="events-hero-status">
                {events.loading ? 'Loading upcoming events…' : events.failed ? 'The event feed is unavailable.' : 'No upcoming campus events.'}
              </p>
            )}
            <a href="#campus-activity"
              onClick={() => { if (section !== 'events' || clubId) changeSection('events'); }}>
              Browse events <ArrowDown aria-hidden="true" />
            </a>
          </section>
        </header>

        <section className="events-content" id="campus-activity" aria-label="Campus activity">
          <nav className="events-tabs" aria-label="Events and communities sections">
            {sections.map(({ id, label }) => (
              <button key={id} type="button" onClick={() => changeSection(id)}
                className={'events-tab events-tab-' + id} aria-current={section === id ? 'page' : undefined}>
                {label}
              </button>
            ))}
          </nav>

          <div hidden={section !== 'vtop'}>
            <VtopEvents key={session?.user.id ?? 'guest'} active={section === 'vtop'} demo={isDashboardPreview(params.toString())} accessToken={session?.accessToken} />
          </div>

          {section !== 'vtop' && <div className="events-board">
            <div className="events-toolbar">
              <label className="events-search">
                <Search aria-hidden="true" />
                <span className="sr-only">Search {section}</span>
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Search ${section}…`} />
              </label>
              {section === 'meetups' && (
                <label className="events-select">
                  <span className="sr-only">Meetup category</span>
                  <select value={category} onChange={(event) => setCategory(event.target.value)}>
                    <option value="">All categories</option>
                    {meetupCategories.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
              )}
              {section === 'meetups' && (session ? (
                <button className="events-button events-secondary" type="button" aria-expanded={form === 'meetup'}
                  onClick={() => setForm(form === 'meetup' ? undefined : 'meetup')}>Create meetup</button>
              ) : <Link className="events-button events-secondary" to="/login">Sign in to create a meetup</Link>)}
              {section === 'events' && canPublish && (
                <button className="events-button events-secondary" type="button" aria-expanded={form === 'publish'}
                  onClick={() => setForm(form === 'publish' ? undefined : 'publish')}>Publish event</button>
              )}
            </div>

            {section === 'events' && clubId && (
              <div className="events-filter">
                <span>{activeClub?.name ?? visibleEvents[0]?.club?.name ?? 'Filtered by club'}</span>
                <button type="button" onClick={() => changeSection('events')} aria-label="Clear club filter"><X /></button>
              </div>
            )}
            {form === 'meetup' && session && section === 'meetups' && (
              <MeetupForm pending={pending === 'create'}
                submit={(body) => act({ key: 'create', path: api + '/meetups', success: 'Meetup created.', body })} />
            )}
            {form === 'publish' && canPublish && section === 'events' && (
              <EventForm pending={pending === 'publish'}
                clubs={clubs.items.filter((club) => session.user.role === 'ADMIN' || club.admin.id === session.user.id)}
                submit={(body) => act({ key: 'publish', path: api, success: 'Event published.', body })} />
            )}
            {notice && (
              <p className={`events-feedback${notice.error ? ' events-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
                {notice.text}
              </p>
            )}
            {currentFeed.failed ? (
              <div className="events-empty" role="status">
                <p>Couldn’t load {section}. Please try again.</p>
                <button type="button" className="events-button events-secondary" onClick={retry}>Try again</button>
              </div>
            ) : currentFeed.loading ? (
              <p className="events-empty" role="status">Loading {section}…</p>
            ) : visible.length === 0 ? (
              <p className="events-empty" role="status">
                {term || category || clubId ? 'Nothing matches your filters.' : section === 'clubs' ? 'No clubs have been listed yet.' : `No upcoming ${section}.`}
              </p>
            ) : (
              <div>
                {!form && section === 'events' && <DashboardPages key={term + (clubId ?? '')} items={visibleEvents} label="Event" limit={2} renderItem={(event) => {
                  const url = registrationLink(event.registrationUrl);
                  const internal = event.isInternalRegistration !== false;
                  return (
                    <article className="events-card" key={event.id}>
                      <div className="events-card-heading">
                        <EventDate date={event.startsAt} />
                        <div>
                          {event.club && (
                            <button className="events-text-link" type="button" onClick={() => changeSection('events', event.club?.id)}>
                              {event.club.name}
                            </button>
                          )}
                          <h2>{event.title}</h2>
                        </div>
                      </div>
                      <p className="events-meta"><Clock3 aria-hidden="true" /><time dateTime={event.startsAt}>{timeRange(event.startsAt, event.endsAt)}</time></p>
                      <p className="events-meta"><MapPin aria-hidden="true" />{event.venue}</p>
                      <p className="events-description">{event.description}</p>
                      <div className="events-card-footer">
                        <span className="events-capacity">
                          {internal ? `${event.seatsRemaining} of ${event.capacity} seats left` : `Capacity: ${event.capacity}`}
                        </span>
                        <div className="events-actions">
                          {internal && (session && event.isRegistered ? (
                            <span className="events-confirmed">Registered</span>
                          ) : event.seatsRemaining === 0 ? (
                            <span className="events-capacity">Event full</span>
                          ) : session ? (
                            <button type="button" className="events-button" disabled={Boolean(pending)} onClick={() => void reserveSeat(event.id)}>
                              {pending === event.id ? 'Registering…' : 'Reserve seat'}
                            </button>
                          ) : <Link className="events-button" to="/login">Sign in to register</Link>)}
                          {url && (
                            <a className={`events-button${internal ? ' events-secondary' : ''}`}
                              href={url} target="_blank" rel="noopener noreferrer">
                              {internal ? 'Registration link' : 'Register externally'} <ArrowUpRight aria-hidden="true" />
                            </a>
                          )}
                          {!internal && !url && <span className="events-capacity">Registration link unavailable</span>}
                        </div>
                      </div>
                    </article>
                  );
                }} />}
                {section === 'clubs' && <DashboardPages key={term} items={visibleClubs} label="Club" limit={2} renderItem={(club) => {
                  const upcoming = events.items.filter((event) => event.club?.id === club.id);
                  return (
                    <article className="events-card" key={club.id}>
                      <div className="events-card-heading">
                        <div className="events-card-icon"><Users aria-hidden="true" /></div>
                        <div><span className="events-category">{readableCategory(club.category)}</span><h2>{club.name}</h2></div>
                      </div>
                      <p className="events-description">{club.description}</p>
                      <div className="events-card-footer">
                        <span className="events-capacity">
                          {upcoming.length ? `Next: ${upcoming[0].title}` : events.failed || events.loading ? '' : 'No upcoming club events'}
                        </span>
                        <button className="events-button" type="button" onClick={() => changeSection('events', club.id)}>
                          View club events <ArrowUpRight aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                }} />}
                {!form && section === 'meetups' && <DashboardPages key={term + category} items={visibleMeetups} label="Meetup" limit={2} renderItem={(meetup) => {
                  const full = meetup._count.participants >= meetup.maxPeople;
                  return (
                    <article className="events-card events-meetup" key={meetup.id}>
                      <div className="events-card-heading">
                        <EventDate date={meetup.meetupAt} />
                        <div><span className="events-category">{readableCategory(meetup.category)}</span><h2>{meetup.title}</h2></div>
                      </div>
                      <p className="events-meta"><Clock3 aria-hidden="true" /><time dateTime={meetup.meetupAt}>{timeRange(meetup.meetupAt)}</time></p>
                      <p className="events-meta"><MapPin aria-hidden="true" />{meetup.location}</p>
                      <p className="events-meta"><Users aria-hidden="true" />Hosted by {meetup.creator.fullName}</p>
                      {meetup.notes && <p className="events-description">{meetup.notes}</p>}
                      <div className="events-card-footer">
                        <span className="events-capacity">{meetup._count.participants} of {meetup.maxPeople} joined</span>
                        {session && (meetup.hasJoined || session.user.id === meetup.creator.id) ? (
                          <span className="events-confirmed">Joined</span>
                        ) : full ? <span className="events-capacity">Meetup full</span> : session ? (
                          <button type="button" className="events-button" disabled={Boolean(pending)}
                            onClick={() => void joinMeetup(meetup.id)}>
                            {pending === meetup.id ? 'Joining…' : 'Join meetup'}
                          </button>
                        ) : <Link className="events-button" to="/login">Sign in to join</Link>}
                      </div>
                    </article>
                  );
                }} />}
              </div>
            )}
          </div>}
        </section>
      </div>
    </div>
  );
}
