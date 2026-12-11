import { useEffect, useState } from 'react';
import { ArrowDown, CalendarDays, Clock3, MapPin, Search, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardPages } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';
import { apiRequest, getStoredSession, type MeetupRecord } from '../lib/api.ts';
import { isDashboardPreview } from '../lib/dashboard-preview.ts';
import { MeetupForm } from './events/CommunityForms.tsx';
import { meetupCategories, type ClubRecord } from './events/types.ts';
import { VtopEvents } from './events/VtopEvents.tsx';
import './events/events.css';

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
  if (!Number.isFinite(startDate.getTime())) return 'Time to be announced';
  const date = dateFormat.format(startDate);
  const time = clockFormat.format(startDate);
  if (!end) return `${date} · ${time} IST`;
  const endDate = new Date(end);
  if (!Number.isFinite(endDate.getTime())) return `${date} · ${time} IST`;
  const endTime = clockFormat.format(endDate);
  const endDay = dateFormat.format(endDate);
  return `${date} · ${time} – ${date === endDay ? '' : endDay + ' · '}${endTime} IST`;
}

function readableCategory(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function EventDate({ date }: { date: string }) {
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) return null;
  const parts = dayMonthFormat.formatToParts(parsed);
  return (
    <time className="events-date" dateTime={date}>
      <strong>{parts.find((part) => part.type === 'day')?.value}</strong>
      <span>{parts.find((part) => part.type === 'month')?.value}</span>
    </time>
  );
}

export function EventsPage() {
  const [params, setParams] = useSearchParams();
  const section = sections.find(({ id }) => id === params.get('view'))?.id ?? 'vtop';
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [session, setSession] = useState(getStoredSession);
  const [clubs, setClubs] = useState<Feed<ClubRecord>>(emptyFeed);
  const [meetups, setMeetups] = useState<Feed<Meetup>>(emptyFeed);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState('');
  const log = usePageLog();
  const [formOpen, setFormOpen] = useState(false);
  const account = session?.accessToken;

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
      void apiRequest<Record<string, T[]>>(path, { signal, token: account, renewSession: true })
        .then((data) => {
          if (!signal.aborted) {
            update({ items: select(data) ?? [], loading: false, failed: false, loadedAt: Date.now() });
          }
        })
        .catch(() => {
          if (!signal.aborted) {
            update({ items: [], loading: false, failed: true });
            log({ text: 'Could not load ' + path.split('/').at(-1) + '.', error: true });
          }
        });
    }
    load<ClubRecord>(api + '/clubs', (data) => data.clubs, setClubs);
    load<Meetup>(api + '/meetups', (data) => data.meetups, setMeetups);
    return () => controller.abort();
  }, [account, version, log]);

  function changeSection(view: string) {
    setQuery('');
    setCategory('');
    setFormOpen(false);
    setParams(view === 'vtop' ? {} : { view });
  }

  function retry() {
    if (clubs.failed) setClubs(emptyFeed);
    if (meetups.failed) setMeetups(emptyFeed);
    setVersion((previous) => previous + 1);
  }

  async function act({ key, path, success, body, onSuccess }: ActivityAction) {
    if (pending) return;
    setPending(key);
    try {
      const response = await apiRequest<{ vtopSyncMessage?: string }>(path, {
        method: 'POST',
        body: body && JSON.stringify(body),
      });
      onSuccess?.();
      setFormOpen(false);
      log({ text: response.vtopSyncMessage ?? success });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      log({
        error: true,
        text: message && !message.includes('\n') ? message : 'That action could not be completed. Try again.',
      });
    } finally {
      setPending('');
      setVersion((previous) => previous + 1);
    }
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

  const nextMeetup = meetups.items.find((meetup) => Date.parse(meetup.meetupAt) >= (meetups.loadedAt ?? 0));
  const currentFeed = { clubs, meetups }[section === 'vtop' ? 'meetups' : section];
  const term = query.trim().toLowerCase();
  const matches = (...values: (string | null | undefined)[]) =>
    values.some((value) => value?.toLowerCase().includes(term));
  const visibleClubs = clubs.items.filter((club) => matches(club.name, club.category, club.description));
  const visibleMeetups = meetups.items.filter((meetup) =>
    (!category || meetup.category === category) && matches(meetup.title, meetup.location, meetup.notes, meetup.creator.fullName));
  const visible = { clubs: visibleClubs, meetups: visibleMeetups }[section === 'vtop' ? 'meetups' : section];

  return (
    <div className="vitsy events-hub">
      <div className="events-stage">
        <header className="events-hero">
          <div className="events-hero-main">
            <h1>Events &amp; <br />Communities</h1>
            <p>Find what’s happening at VIT.</p>
          </div>
          <section className="events-hero-side" aria-labelledby="next-on-campus">
            <h2 id="next-on-campus"><CalendarDays aria-hidden="true" /> Next meetup</h2>
            {nextMeetup ? (
              <div className="events-hero-feature">
                <EventDate date={nextMeetup.meetupAt} />
                <div>
                  <h3>{nextMeetup.title}</h3>
                  <p>{clockFormat.format(new Date(nextMeetup.meetupAt))} IST · {nextMeetup.location}</p>
                </div>
              </div>
            ) : (
              <p className="events-hero-status">
                {meetups.loading ? 'Loading upcoming meetups…' : meetups.failed ? 'The meetup feed is unavailable.' : 'No upcoming student meetups.'}
              </p>
            )}
            <a href="#campus-activity"
              onClick={() => { if (section !== 'meetups') changeSection('meetups'); }}>
              Browse meetups <ArrowDown aria-hidden="true" />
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
                <button className="events-button events-secondary" type="button" aria-expanded={formOpen}
                  onClick={() => setFormOpen((open) => !open)}>Create meetup</button>
              ) : <Link className="events-button events-secondary" to="/login">Sign in to create a meetup</Link>)}
            </div>

            {formOpen && session && section === 'meetups' && (
              <MeetupForm pending={pending === 'create'}
                submit={(body) => act({ key: 'create', path: api + '/meetups', success: 'Meetup created.', body })} />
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
                {term || category ? 'Nothing matches your filters.' : section === 'clubs' ? 'No clubs have been listed yet.' : `No upcoming ${section}.`}
              </p>
            ) : (
              <div>
                {section === 'clubs' && <DashboardPages key={term} items={visibleClubs} label="Club" limit={2} renderItem={(club) => (
                  <article className="events-card" key={club.id}>
                    <div className="events-card-heading">
                      <div className="events-card-icon"><Users aria-hidden="true" /></div>
                      <div><span className="events-category">{readableCategory(club.category)}</span><h2>{club.name}</h2></div>
                    </div>
                    <p className="events-description">{club.description}</p>
                    <div className="events-card-footer">
                      <span className="events-capacity">Lead: {club.admin.fullName}</span>
                    </div>
                  </article>
                )} />}
                {!formOpen && section === 'meetups' && <DashboardPages key={term + category} items={visibleMeetups} label="Meetup" limit={2} renderItem={(meetup) => {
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
