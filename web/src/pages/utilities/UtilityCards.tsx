import { useState } from 'react';
import { ArrowUpRight, Building2, CalendarDays, Clock3, MapPin, MessageSquare, PackageSearch, ShoppingBag, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { resolveApiUrl, type CampusFacilityRecord, type StoredSession } from '../../lib/api.ts';
import {
  label, marketStatuses, price, reportDate, safeLink, useUtilityRequest, utilityApi, writeUtility,
  type Application, type Listing, type Match, type Project, type Report, type RunUtilityAction,
} from './data.ts';
import { UtilityMessageForm } from './UtilityForms.tsx';

interface CardControls {
  session: StoredSession | null;
  busy: boolean;
  revision: number;
  run: RunUtilityAction;
}

function PhotoLink({ url }: { url?: string | null }) {
  const href = url && /^\/api\/v1\/utilities\/lost-found\/[0-9a-f-]{36}\/photo$/i.test(url)
    ? resolveApiUrl(url)
    : safeLink(url);
  return href ? <a className="utility-link" href={href} target="_blank" rel="noopener noreferrer">View photo <ArrowUpRight aria-hidden="true" /></a> : null;
}

function MatchCard({ match, itemId, busy, run }: { match: Match; itemId: string; busy: boolean; run: RunUtilityAction }) {
  const [contacting, setContacting] = useState(false);
  const other = match.lostItem.id === itemId ? match.foundItem : match.lostItem;
  const path = `/lost-found/matches/${match.id}`;

  return (
    <li className="utility-detail">
      <div className="utility-row utility-spread">
        <h3>{other.title}</h3>
        <span className="utility-chip">{Math.round(match.score * 100)}% match score</span>
      </div>
      <p>{other.description}</p>
      <p className="utility-muted">{other.reporter.fullName}{other.locationNote ? ` · ${other.locationNote}` : ''}</p>
      <PhotoLink url={other.imageUrl} />
      {match.status === 'PENDING' ? (
        <div className="utility-row">
          <button className="utility-button utility-white" type="button" disabled={busy}
            onClick={() => run(async () => {
              await writeUtility(path, 'PATCH', { status: 'CONFIRMED' });
              return 'Return confirmed. Both reports are resolved.';
            })}>Confirm return</button>
          <button className="utility-link-button" type="button" disabled={busy}
            onClick={() => run(async () => {
              await writeUtility(path, 'PATCH', { status: 'DISMISSED' });
              return 'Match dismissed.';
            })}>Dismiss match</button>
        </div>
      ) : <span className="utility-muted">{label(match.status)}</span>}
      {match.status !== 'DISMISSED' && (contacting ? (
        <UtilityMessageForm title="Send message" disclosure="Your message and VIT email go privately to the other reporter."
          pending={busy} cancel={() => setContacting(false)}
          submit={(message) => run(async () => {
            const result = await writeUtility<{ alreadySent: boolean }>(path + '/contact', 'POST', { message });
            return result.alreadySent ? 'You already contacted this reporter about the match.' : 'Message sent to the reporter.';
          }, () => setContacting(false))} />
      ) : (
        <button className="utility-link-button" type="button" disabled={busy} onClick={() => setContacting(true)}>Contact reporter</button>
      ))}
    </li>
  );
}

export function ReportCard({ item, session, busy, revision, run, openMatches = false }: CardControls & { item: Report; openMatches?: boolean }) {
  const [showMatches, setShowMatches] = useState(openMatches);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [contacting, setContacting] = useState(false);
  const [sentTo, setSentTo] = useState<string>();
  const [reload, setReload] = useState(0);
  const own = item.reporter.id === session?.user.id;
  const path = `/lost-found/${item.id}`;
  const matches = useUtilityRequest<{ matches: Match[] }>(own && showMatches ? utilityApi + path + '/matches' : null,
    session?.accessToken, revision + reload);
  const location = item.locationNote || item.building?.name;
  const date = reportDate(item.occurredAt ?? item.createdAt);

  return (
    <article className="utility-card">
      <div className="utility-card-head">
        <span className="utility-icon utility-icon-report"><PackageSearch aria-hidden="true" /></span>
        <div>
          <span className="utility-kicker">{label(item.kind)} · {label(item.category)}</span>
          <h2>{item.title}</h2>
        </div>
      </div>
      <p>{item.description}</p>
      {location && <p className="utility-meta"><MapPin aria-hidden="true" />{location}</p>}
      {date && <p className="utility-meta"><CalendarDays aria-hidden="true" />{date}</p>}
      <p className="utility-muted">Reported by {item.reporter.fullName}</p>
      <PhotoLink url={item.imageUrl} />
      <footer className="utility-row utility-spread">
        <span className={item.status === 'RESOLVED' ? 'utility-chip utility-chip-good' : 'utility-chip'}>
          Status: {label(item.status)}
        </span>
        {own ? <div className="utility-row">
          <button type="button" className="utility-button utility-white" aria-expanded={showMatches}
            onClick={() => setShowMatches(!showMatches)}>
            {showMatches ? 'Hide matches' : `Review matches${item.pendingMatches ? ` (${item.pendingMatches})` : ''}`}
          </button>
          {item.status !== 'RESOLVED' && (
            <button type="button" className="utility-link-button" disabled={busy}
              onClick={() => run(async () => {
                await writeUtility(path + '/status', 'PATCH', { status: 'RESOLVED' });
                return 'Report marked resolved.';
              })}>Mark resolved</button>
          )}
          {item.status === 'RESOLVED' && !confirmRemoval && (
            <button type="button" className="utility-link-button" disabled={busy}
              onClick={() => setConfirmRemoval(true)}>Remove report</button>
          )}
        </div> : item.status !== 'RESOLVED' && (session ? (
          sentTo === session.user.id ? <span className="utility-chip utility-chip-good">Message sent</span> : (
            <button type="button" className="utility-button" aria-expanded={contacting}
              onClick={() => setContacting(!contacting)}>
              <MessageSquare aria-hidden="true" /> {contacting ? 'Close' : 'Contact reporter'}
            </button>
          )
        ) : <Link className="utility-button" to="/login">Sign in to contact</Link>)}
      </footer>
      {own && item.status === 'RESOLVED' && confirmRemoval && <div className="utility-detail utility-row">
        <p>Remove this resolved report from Lost &amp; Found?</p>
        <button className="utility-button utility-white" type="button" disabled={busy} onClick={() => run(async () => {
          await writeUtility(path, 'DELETE');
          return 'Report removed.';
        })}>Confirm removal</button>
        <button className="utility-link-button" type="button" disabled={busy} onClick={() => setConfirmRemoval(false)}>Cancel</button>
      </div>}
      {contacting && session && !own && item.status !== 'RESOLVED' && (
        <div className="utility-detail-stack">
          <UtilityMessageForm
            title="Send message"
            disclosure={`Your message and VIT email go privately to ${item.reporter.fullName} in Alerts & Account.`}
            pending={busy}
            cancel={() => setContacting(false)}
            submit={(message) => run(async () => {
              const result = await writeUtility<{ alreadySent: boolean }>(path + '/contact', 'POST', { message });
              return result.alreadySent
                ? 'You already contacted this reporter.'
                : `Message sent to ${item.reporter.fullName}.`;
            }, () => { setSentTo(session.user.id); setContacting(false); })}
          />
        </div>
      )}
      {own && showMatches && (
        <div className="utility-detail-stack">
          {matches.loading ? <p role="status">Loading matches…</p> :
            matches.failed ? <button className="utility-link-button" type="button" onClick={() => setReload(reload + 1)}>Retry loading matches</button> :
              matches.data?.matches.length ? (
                <>
                  <p className="utility-muted">Confirm a return after the item has been handed back. This resolves both reports.</p>
                  <ul className="utility-detail-stack">
                    {matches.data.matches.map((match) => <MatchCard key={match.id} match={match} itemId={item.id} busy={busy} run={run} />)}
                  </ul>
                </>
              ) : <p role="status">No possible matches yet.</p>}
        </div>
      )}
    </article>
  );
}

export function ListingCard({ item, session, busy, run }: CardControls & { item: Listing }) {
  const [contacting, setContacting] = useState(false);
  const [sentTo, setSentTo] = useState<string>();
  const own = item.seller.id === session?.user.id;
  const path = `/marketplace/${item.id}`;

  return (
    <article className="utility-card">
      <div className="utility-card-head">
        <span className="utility-icon utility-icon-market"><ShoppingBag aria-hidden="true" /></span>
        <div>
          <span className="utility-kicker">{label(item.category)} · {label(item.condition)}</span>
          <h2>{item.title}</h2>
        </div>
      </div>
      <p>{item.description}</p>
      <p className="utility-muted">Listed by {item.seller.fullName}</p>
      <PhotoLink url={item.imageUrl} />
      <footer className="utility-row utility-spread">
        <div className="utility-row">
          <strong className="utility-price">{item.isExchange ? (item.priceInr > 0 ? `${price(item.priceInr)} or exchange` : 'Exchange') : price(item.priceInr)}</strong>
          <span className="utility-chip">{label(item.status)}</span>
        </div>
        {own ? (
          <label className="utility-select">
            <span className="sr-only">Status for {item.title}</span>
            <select value={item.status} disabled={busy} onChange={(event) => {
              const status = event.target.value;
              run(async () => {
                await writeUtility(path + '/status', 'PATCH', { status });
                return 'Listing status updated.';
              });
            }}>
              {marketStatuses.map(([status, title]) => <option key={status} value={status}>{title}</option>)}
            </select>
          </label>
        ) : item.status === 'AVAILABLE' && (session ? (
          sentTo === session.user.id ? <span className="utility-chip">Inquiry sent</span> :
            <button type="button" className="utility-button" aria-expanded={contacting}
              onClick={() => setContacting(!contacting)}>Contact seller</button>
        ) : <Link className="utility-button" to="/login">Sign in to contact</Link>)}
      </footer>
      {contacting && session && !own && item.status === 'AVAILABLE' && (
        <UtilityMessageForm title="Send inquiry" disclosure="Your message and VIT email go privately to the seller."
          pending={busy} cancel={() => setContacting(false)}
          submit={(message) => run(async () => {
            const result = await writeUtility<{ alreadySent: boolean }>(path + '/inquire', 'POST', { message });
            return result.alreadySent ? 'You already sent an inquiry about this listing.' : 'Inquiry sent to the seller.';
          }, () => { setSentTo(session.user.id); setContacting(false); })} />
      )}
    </article>
  );
}

export function ProjectCard({ post, session, busy, revision, run }: CardControls & { post: Project }) {
  const [applying, setApplying] = useState(false);
  const [showResponses, setShowResponses] = useState(false);
  const [reload, setReload] = useState(0);
  const own = post.author.id === session?.user.id;
  const path = `/collaborators/${post.id}`;
  const responses = useUtilityRequest<{ interests: Application[] }>(own && showResponses ? utilityApi + path + '/interests' : null,
    session?.accessToken, revision + reload);

  return (
    <article className="utility-card">
      <div className="utility-card-head">
        <span className="utility-icon utility-icon-project"><UsersRound aria-hidden="true" /></span>
        <div>
          <span className="utility-kicker">{label(post.domain)}</span>
          <h2>{post.title}</h2>
        </div>
      </div>
      <p>{post.description}</p>
      <ul className="utility-row" aria-label="Skills needed">
        {post.skillsNeeded.map((skill) => <li className="utility-chip" key={skill}>{skill}</li>)}
      </ul>
      <p className="utility-muted">Posted by {post.author.fullName}{post.author.branch ? ` · ${post.author.branch}` : ''}</p>
      <footer className="utility-row utility-spread">
        <span className="utility-muted">Team target: {post.teamSizeMax}{post.isOpen ? '' : ' · Closed'}</span>
        {own ? (
          <div className="utility-row">
            <button type="button" className="utility-button utility-white" aria-expanded={showResponses}
              onClick={() => setShowResponses(!showResponses)}>
              {showResponses ? 'Hide applications' : `Applications (${post._count.interests})`}
            </button>
            <button type="button" className="utility-link-button" disabled={busy}
              onClick={() => run(async () => {
                await writeUtility(path + '/status', 'PATCH', { isOpen: !post.isOpen });
                return post.isOpen ? 'Project closed to new applications.' : 'Project reopened.';
              })}>{post.isOpen ? 'Close post' : 'Reopen post'}</button>
          </div>
        ) : post.isOpen && (session ? (
          post.hasApplied ? <span className="utility-chip">Application sent</span> :
            <button type="button" className="utility-button" aria-expanded={applying}
              onClick={() => setApplying(!applying)}><MessageSquare aria-hidden="true" /> Express interest</button>
        ) : <Link className="utility-button" to="/login">Sign in to apply</Link>)}
      </footer>
      {applying && session && !own && post.isOpen && !post.hasApplied && (
        <UtilityMessageForm title="Send application" disclosure="Your message and VIT email go privately to the project author."
          pending={busy} cancel={() => setApplying(false)}
          submit={(message) => run(async () => {
            await writeUtility(path + '/interest', 'POST', { message, shareContact: true });
            return 'Application sent to the project author.';
          }, () => setApplying(false))} />
      )}
      {own && showResponses && (
        <div className="utility-detail-stack">
          {responses.loading ? <p role="status">Loading applications…</p> :
            responses.failed ? <button type="button" className="utility-link-button" onClick={() => setReload(reload + 1)}>Retry loading applications</button> :
              responses.data?.interests.length ? (
                <ul className="utility-detail-stack" aria-label="Applications">
                  {responses.data.interests.map((entry) => (
                    <li className="utility-detail" key={entry.id}><h3>{entry.user.fullName}</h3><p>{entry.message}</p></li>
                  ))}
                </ul>
              ) : <p role="status">No applications yet.</p>}
        </div>
      )}
    </article>
  );
}

export function DirectoryCard({ place }: { place: CampusFacilityRecord }) {
  const maps = new URL('https://www.google.com/maps/dir/');
  maps.search = new URLSearchParams({
    api: '1', destination: place.mapLabel ?? place.name + ', VIT Vellore', travelmode: 'walking',
  }).toString();
  return (
    <article className="utility-card utility-directory-card">
      <div className="utility-card-head">
        <span className="utility-icon utility-icon-directory"><Building2 aria-hidden="true" /></span>
        <div>
          <span className="utility-kicker">{label(place.category)}</span>
          <h2>{place.name}</h2>
        </div>
      </div>
      <p className="utility-row utility-meta"><MapPin aria-hidden="true" /> {place.locationText}</p>
      <p className="utility-row utility-meta"><Clock3 aria-hidden="true" /> {place.openHours}</p>
      <footer className="utility-row utility-spread">
        <a className="utility-button utility-white" href={maps.href} target="_blank" rel="noopener noreferrer">
          Open in Google Maps <ArrowUpRight aria-hidden="true" />
        </a>
      </footer>
    </article>
  );
}
