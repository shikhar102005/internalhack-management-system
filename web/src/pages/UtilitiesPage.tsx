import { useEffect, useState } from 'react';
import { ArrowDown, Building2, PackageSearch, Search, ShoppingBag, UsersRound } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardPages } from '../components/DashboardPage.tsx';
import { getStoredSession, type CampusFacilityRecord } from '../lib/api.ts';
import { DirectoryCard, ListingCard, ProjectCard, ReportCard } from './utilities/UtilityCards.tsx';
import { createLabels, UtilityCreateForm } from './utilities/UtilityForms.tsx';
import {
  categories, directoryCategories, label, marketStatuses, requestError, useUtilityRequest, utilityApi, writeUtility,
  type Listing, type Project, type Report, type RunUtilityAction,
} from './utilities/data.ts';
import './utilities/utilities.css';

const sections = [
  { id: 'lost-found', name: 'Lost & Found', icon: PackageSearch, about: 'Report a missing or found item and get alerts when a report looks like a match.' },
  { id: 'marketplace', name: 'Marketplace', icon: ShoppingBag, about: 'List an item for sale, exchange, or giveaway on campus.' },
  { id: 'collaborators', name: 'Collaborators', icon: UsersRound, about: 'Find teammates by project interests and skills.' },
  { id: 'directory', name: 'Campus directory', icon: Building2, about: 'Browse campus cafés, libraries, gyms, ATMs, sports courts, and medical facilities with live hours.' },
] as const;
type PageSection = typeof sections[number]['id'];

export function UtilitiesPage() {
  const [params, setParams] = useSearchParams();
  const selected = sections.find((section) => section.id === params.get('view')) ?? sections[0];
  const { id: view, icon: SectionIcon } = selected;
  const [session, setSession] = useState(getStoredSession);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [mine, setMine] = useState(false);
  const [compose, setCompose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const syncSession = () => {
      const current = getStoredSession();
      setSession(current);
      if (!current) {
        setMine(false);
        setCompose(false);
      }
    };
    window.addEventListener('vit-auth-changed', syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener('vit-auth-changed', syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, []);

  const filters = new URLSearchParams();
  if (mine && session) filters.set('mine', 'true');
  if (view === 'lost-found' || view === 'marketplace') {
    if (query) filters.set('q', query);
    if (category) filters.set('category', category);
    if (kind) filters.set('kind', kind);
    if (status) filters.set('status', status);
  }
  const endpoint = utilityApi + '/' + view + (filters.size ? '?' + filters : '');
  const directoryEndpoint = '/api/v1/services/directory' + (category ? '?category=' + encodeURIComponent(category) : '');
  const token = session?.accessToken;
  const reports = useUtilityRequest<{ items: Report[] }>(view === 'lost-found' ? endpoint : null, token, revision);
  const listings = useUtilityRequest<{ items: Listing[] }>(view === 'marketplace' ? endpoint : null, token, revision);
  const projects = useUtilityRequest<{ posts: Project[] }>(view === 'collaborators' ? endpoint : null, token, revision);
  const directory = useUtilityRequest<{ facilities: CampusFacilityRecord[] }>(
    view === 'directory' ? directoryEndpoint : null, token, revision,
  );
  const feed = view === 'lost-found' ? reports :
    view === 'marketplace' ? listings :
      view === 'collaborators' ? projects : directory;

  function clearFilters() {
    setSearch('');
    setQuery('');
    setCategory('');
    setKind('');
    setStatus('');
  }

  function changeSection(section: PageSection) {
    setParams(section === 'lost-found' ? {} : { view: section });
    clearFilters();
    setMine(false);
    setCompose(false);
    setFeedback(undefined);
  }

  const run: RunUtilityAction = (action, finish) => {
    if (!session || busy) return;
    setBusy(true);
    setFeedback(undefined);
    void action().then((text) => {
      finish?.();
      setFeedback({ text });
      setRevision((value) => value + 1);
    }).catch((error) => {
      setFeedback({ error: true, text: requestError(error, 'Could not complete that action. Try again.') });
    }).finally(() => setBusy(false));
  };

  function create(data: object) {
    run(async () => {
      const result = await writeUtility<{ matches?: unknown[] }>('/' + view, 'POST', data);
      if (view === 'lost-found') {
        const count = result.matches?.length ?? 0;
        return count
          ? `Report posted. Found ${count} possible ${count === 1 ? 'match' : 'matches'} to review.`
          : 'Report posted. We’ll alert you when a possible match is found.';
      }
      return view === 'marketplace' ? 'Your listing is live.' : 'Your project is open for applications.';
    }, () => {
      clearFilters();
      setMine(true);
      setCompose(false);
    });
  }

  const visibleProjects = (projects.data?.posts ?? []).filter((post) =>
    [post.title, post.description, post.domain, ...post.skillsNeeded].some((part) => part.toLowerCase().includes(query.toLowerCase())));
  const visibleFacilities = (directory.data?.facilities ?? []).filter((place) =>
    !query || [place.name, place.locationText, place.openHours, label(place.category), place.building?.name, place.building?.code]
      .some((part) => part?.toLowerCase().includes(query.toLowerCase())));
  const hasResults = view === 'lost-found' ? reports.data?.items.length :
    view === 'marketplace' ? listings.data?.items.length :
      view === 'collaborators' ? visibleProjects.length : visibleFacilities.length;
  const cardControls = { session, busy, revision, run };

  return (
    <div className="vitsy utilities-workspace">
      <div className="utility-stage">
        <header className="utility-hero">
          <div className="utility-title">
            <h1>Student <br />Utilities</h1>
          </div>
          <div className="utility-hero-action">
            <h2><SectionIcon aria-hidden="true" /> {selected.name}</h2>
            <p>{selected.about}</p>
            {view === 'directory' ? (
              <a href="#utility-content" className="utility-button utility-white">
                Browse directory <ArrowDown aria-hidden="true" />
              </a>
            ) : session ? (
              <button type="button" className="utility-button utility-white" aria-expanded={compose} onClick={() => {
                setCompose(true);
                document.getElementById('utility-content')?.scrollIntoView({ block: 'start' });
              }}>{createLabels[view]} <ArrowDown aria-hidden="true" /></button>
            ) : <Link to="/login" className="utility-button utility-white">Sign in to post</Link>}
          </div>
        </header>

        <section id="utility-content" aria-label="Utilities tools">
          <nav className="utility-tabs" aria-label="Utilities sections">
            {sections.map(({ id, name, icon: Icon }) => (
              <button type="button" className={`utility-tab utility-tab-${id}`} key={id} disabled={busy} onClick={() => changeSection(id)}
                aria-current={view === id ? 'page' : undefined}><Icon aria-hidden="true" />{name}</button>
            ))}
          </nav>

          <div className={`utility-board utility-board-${view}`}>
            {compose && session && view !== 'directory' && (
              <UtilityCreateForm key={view} section={view} pending={busy} submit={create} cancel={() => setCompose(false)} />
            )}
            <form className="utility-toolbar" aria-label={`Search ${selected.name}`} onSubmit={(event) => {
              event.preventDefault();
              setQuery(search.trim());
            }}>
              <label className="utility-search">
                <Search aria-hidden="true" />
                <span className="sr-only">Search term</span>
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
                  maxLength={120} placeholder={view === 'collaborators' ? 'Projects or skills' : view === 'directory' ? 'Facilities or locations…' : 'Search items…'} />
              </label>
              <button className="utility-button utility-white" type="submit">Search</button>
              {view !== 'collaborators' && (
                <label className="utility-select">
                  <span className="sr-only">Category</span>
                  <select value={category} onChange={(event) => setCategory(event.target.value)}>
                    <option value="">All categories</option>
                    {(view === 'directory' ? directoryCategories : categories).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                  </select>
                </label>
              )}
              {(view === 'lost-found' || view === 'marketplace') && (
                <label className="utility-select">
                  <span className="sr-only">{view === 'lost-found' ? 'Report type' : 'Listing type'}</span>
                  <select value={kind} onChange={(event) => setKind(event.target.value)}>
                    <option value="">All types</option>
                    {view === 'lost-found' ? <>
                      <option value="LOST">Lost</option><option value="FOUND">Found</option>
                    </> : <><option value="SALE">Sale or giveaway</option><option value="EXCHANGE">Exchange</option></>}
                  </select>
                </label>
              )}
              {view === 'lost-found' && <label className="utility-select">
                <span className="sr-only">Report status</span>
                <select value={status} onChange={(event) => setStatus(event.target.value)}>
                  <option value="">All statuses</option><option value="OPEN">Open</option>
                  <option value="MATCHED">Matched</option><option value="RESOLVED">Resolved</option>
                </select>
              </label>}
              {view === 'marketplace' && mine && <label className="utility-select">
                <span className="sr-only">Listing status</span>
                <select value={status} onChange={(event) => setStatus(event.target.value)}>
                  <option value="">All statuses</option>
                  {marketStatuses.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
              </label>}
              {session && view !== 'directory' && <label className="utility-own">
                <input type="checkbox" checked={mine} onChange={(event) => { setMine(event.target.checked); setStatus(''); }} />
                {view === 'lost-found' ? 'My reports' : view === 'marketplace' ? 'My listings' : 'My projects'}
              </label>}
            </form>

            {feedback && <p className={`utility-feedback${feedback.error ? ' utility-error' : ''}`}
              role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}

            {feed.loading ? <p className="utility-state" role="status">Loading {selected.name.toLowerCase()}…</p> :
              feed.failed ? (
                <div className="utility-state" role="status">
                  <p>Couldn’t load {selected.name.toLowerCase()}.</p>
                  <button type="button" className="utility-button utility-white" onClick={() => setRevision((value) => value + 1)}>Try again</button>
                </div>
              ) : !hasResults ? (
                <div className="utility-state" role="status">
                  <p>{query || category || kind || status ? 'Nothing matches your filters.' : view === 'directory' ? 'No facilities found.' : mine ? 'You haven’t posted here yet.' : 'No posts yet.'}</p>
                  {(query || category || kind || status) && <button type="button" className="utility-link-button" onClick={clearFilters}>Clear filters</button>}
                </div>
              ) : (
                <div>
                  {!compose && view === 'lost-found' && <DashboardPages key={endpoint} items={reports.data?.items ?? []} label="Report" limit={2} renderItem={(item) => <ReportCard key={item.id} item={item} {...cardControls} />} />}
                  {!compose && view === 'marketplace' && <DashboardPages key={endpoint} items={listings.data?.items ?? []} label="Listing" limit={2} renderItem={(item) => <ListingCard key={item.id} item={item} {...cardControls} />} />}
                  {!compose && view === 'collaborators' && <DashboardPages key={endpoint + query} items={visibleProjects} label="Project" limit={2} renderItem={(post) => <ProjectCard key={post.id} post={post} {...cardControls} />} />}
                  {!compose && view === 'directory' && <DashboardPages key={directoryEndpoint + query} items={visibleFacilities} label="Directory" limit={4} renderItem={(place) => <DirectoryCard key={place.id} place={place} />} />}
                </div>
              )}
          </div>
        </section>
      </div>
    </div>
  );
}
