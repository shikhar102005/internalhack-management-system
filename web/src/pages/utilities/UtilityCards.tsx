import { useRef, useState } from 'react';
import { ArrowUpRight, Building2, CalendarDays, Clipboard, Clock3, MapPin, MessageSquare, PackageSearch, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiRequest, resolveApiUrl, type CampusFacilityRecord, type StoredSession } from '../../lib/api.ts';
import { lostFoundPhoneError, normalizeLostFoundPhone } from '../../../../shared/lost-found-phone.ts';
import {
  label, reportDate, safeLink, textField, useUtilityRequest, utilityApi, writeUtility,
  type Application, type Match, type MatchMessage, type Project, type Report, type RunUtilityAction,
} from './data.ts';
import { ReportPhoneField, UtilityMessageForm } from './UtilityForms.tsx';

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

function CopyReportPhone({ id }: { id: string }) {
  const [copying, setCopying] = useState(false);
  const [status, setStatus] = useState('');

  async function copy() {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      setStatus('Clipboard access is unavailable. You can message the reporter instead.');
      return;
    }
    setCopying(true);
    setStatus('');
    try {
      const contact = apiRequest<{ phone: string }>(`${utilityApi}/lost-found/${id}/phone`);
      if (typeof ClipboardItem === 'function' && typeof clipboard.write === 'function') {
        await clipboard.write([new ClipboardItem({
          'text/plain': contact.then(({ phone }) => new Blob([phone], { type: 'text/plain' })),
        })]);
      } else {
        await clipboard.writeText((await contact).phone);
      }
      setStatus('Phone number copied.');
    } catch {
      setStatus('Couldn’t copy the number. Try again or send a private message.');
    } finally {
      setCopying(false);
    }
  }

  return <div className="utility-row">
    <button type="button" className="utility-button utility-white" disabled={copying} onClick={() => void copy()}>
      <Clipboard aria-hidden="true" /> {copying ? 'Copying…' : 'Copy phone number'}
    </button>
    {status && <span className="utility-muted" role="status">{status}</span>}
  </div>;
}

function PrivateConversation({ messages, userId, busy, run, path, claimantId, disclosure, allowReply = true,
  openComposer = false, onSent }: {
  messages: MatchMessage[]; userId: string; busy: boolean; run: RunUtilityAction; path: string; claimantId?: string;
  disclosure: string; allowReply?: boolean; openComposer?: boolean; onSent?: () => void;
}) {
  const [contacting, setContacting] = useState(openComposer);
  const [sendError, setSendError] = useState('');
  const attempt = useRef<{ message: string; requestId?: string }>(undefined);
  return <>
      {messages.length > 0 && (
        <ol className="utility-match-messages" aria-label={claimantId ? "Private claim messages" : "Private match messages"} aria-live="polite">
          {messages.map(({ id, senderId, senderName, senderEmail, message }) => (
            <li key={id}>
              <strong>{senderName}{senderId === userId ? ' (you)' : ''}</strong>
              <span><a className="utility-link" href={`mailto:${encodeURIComponent(senderEmail).replace('%40', '@')}`}>{senderEmail}</a></span>
              <p>{message}</p>
            </li>
          ))}
        </ol>
      )}
      {sendError && <p className="utility-error" role="alert">{sendError}</p>}
      {allowReply && (contacting ? (
        <UtilityMessageForm title={messages.length ? 'Send reply' : 'Send message'} disclosure={disclosure}
          pending={busy} cancel={() => setContacting(false)}
          submit={(message) => {
            setSendError('');
            const submission = attempt.current?.message === message ? attempt.current
              : { message, requestId: globalThis.crypto?.randomUUID?.() };
            attempt.current = submission;
            run(async () => {
              await writeUtility(path, 'POST', { ...submission, claimantId });
              return 'Private message sent.';
            }, () => {
              attempt.current = undefined;
              setContacting(false);
              onSent?.();
            }, setSendError);
          }} />
      ) : (
        <button className="utility-link-button" type="button" disabled={busy} onClick={() => setContacting(true)}>
          {messages.length ? 'Reply' : 'Contact reporter'}
        </button>
      ))}
  </>;
}

function MatchCard({ match, itemId, userId, busy, run }: { match: Match; itemId: string; userId: string; busy: boolean; run: RunUtilityAction }) {
  const other = match.lostItem.id === itemId ? match.foundItem : match.lostItem;
  const path = `/lost-found/matches/${match.id}`;
  const messages = match.messages ?? [];

  return (
    <li className="utility-detail">
      <div className="utility-row utility-spread">
        <h3>{other.title}</h3>
        <span className="utility-chip">{Math.round(match.score * 100)}% match score</span>
      </div>
      <p>{other.description}</p>
      <p className="utility-muted">{other.reporter.fullName}{other.locationNote ? ` · ${other.locationNote}` : ''}</p>
      <PhotoLink url={other.imageUrl} />
      {other.hasContactPhone && other.status !== 'RESOLVED' && match.status === 'PENDING' && <CopyReportPhone id={other.id} />}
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
      <PrivateConversation messages={messages} userId={userId} busy={busy} run={run}
        path={path + '/contact'} allowReply={match.status !== 'DISMISSED'}
        disclosure="Your name, VIT email, and message go privately to the other reporter." />
    </li>
  );
}

export function ReportCard({ item, session, busy, revision, run, focusMatch }: CardControls & { item: Report; focusMatch?: string | null }) {
  const [showMatches, setShowMatches] = useState(Boolean(focusMatch));
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [contacting, setContacting] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState('');
  const [sentTo, setSentTo] = useState<string>();
  const [reload, setReload] = useState(0);
  const own = item.reporter.id === session?.user.id;
  const path = `/lost-found/${item.id}`;
  const matches = useUtilityRequest<{ matches: Match[] }>(own && showMatches ? utilityApi + path + '/matches' : null,
    session?.accessToken, revision + reload);
  const contacts = useUtilityRequest<{ conversations: { claimantId: string; name: string; messages: MatchMessage[] }[] }>(
    session && (own ? showMatches : contacting) ? utilityApi + path + '/contact' : null,
    session?.accessToken, revision + reload,
  );
  const conversations = contacts.data?.conversations ?? [];
  const visibleMatches = focusMatch ? matches.data?.matches.filter(({ id }) => id === focusMatch) : matches.data?.matches;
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
            <button type="button" className="utility-link-button" disabled={busy} aria-expanded={editingPhone}
              onClick={() => { setPhoneError(''); setEditingPhone(!editingPhone); }}>
              {item.hasContactPhone ? 'Change contact phone' : 'Add contact phone'}
            </button>
          )}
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
          <button type="button" className="utility-button" aria-expanded={contacting}
            onClick={() => setContacting(!contacting)}>
            <MessageSquare aria-hidden="true" />
            {contacting ? 'Close' : sentTo === session.user.id ? 'Review matches' : item.kind === 'FOUND' ? 'This is my item' : 'Contact reporter'}
          </button>
        ) : <Link className="utility-button" to="/login">Sign in to contact</Link>)}
      </footer>
      {(own ? showMatches : contacting) && <button type="button" className="utility-link-button" onClick={() => setReload((value) => value + 1)}>
        Refresh conversation
      </button>}
      {!own && session && item.hasContactPhone && item.status !== 'RESOLVED' && <CopyReportPhone key={session.user.id} id={item.id} />}
      {own && editingPhone && item.status !== 'RESOLVED' && (
        <form className="utility-message" aria-label="Update contact phone" onSubmit={(event) => {
          event.preventDefault();
          const reporterPhone = normalizeLostFoundPhone(textField(new FormData(event.currentTarget), 'reporterPhone'));
          if (!reporterPhone) {
            setPhoneError(lostFoundPhoneError);
            return;
          }
          setPhoneError('');
          run(async () => {
            await writeUtility(path + '/phone', 'PATCH', { reporterPhone });
            return 'Contact phone updated.';
          }, () => setEditingPhone(false), setPhoneError);
        }}>
          <ReportPhoneField />
          {phoneError && <p className="utility-error" role="alert">{phoneError}</p>}
          <div className="utility-row">
            <button className="utility-button" type="submit" disabled={busy}>Save contact phone</button>
            <button className="utility-link-button" type="button" disabled={busy} onClick={() => setEditingPhone(false)}>Cancel</button>
          </div>
        </form>
      )}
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
          {sentTo === session.user.id && <span className="utility-chip utility-chip-good">Message sent</span>}
          <PrivateConversation messages={conversations[0]?.messages ?? []} userId={session.user.id} busy={busy} run={run}
            path={path + '/contact'} openComposer onSent={() => setSentTo(session.user.id)}
            disclosure={`Your name, VIT email, and message go privately to ${item.reporter.fullName} in Review matches.`} />
        </div>
      )}
      {own && showMatches && (
        <div className="utility-detail-stack">
          {contacts.failed && <button className="utility-link-button" type="button" onClick={() => setReload(reload + 1)}>Retry loading private messages</button>}
          {conversations.length > 0 && (
            <section className="utility-detail-stack" aria-label="Claims on your report">
              <h3>Claims on your report</h3>
              {conversations.map(({ claimantId, name, messages }) => (
                <div className="utility-detail" key={claimantId}>
                  <h4>{name}</h4>
                  <PrivateConversation messages={messages} userId={item.reporter.id} busy={busy} run={run}
                    path={path + '/contact'} claimantId={claimantId} allowReply={item.status !== 'RESOLVED'}
                    disclosure={`Your reply goes privately to ${name}.`} />
                </div>
              ))}
            </section>
          )}
          {matches.loading ? <p role="status">Loading matches…</p> :
            matches.failed ? <button className="utility-link-button" type="button" onClick={() => setReload(reload + 1)}>Retry loading matches</button> :
              visibleMatches?.length ? (
                <>
                  <p className="utility-muted">Confirm a return after the item has been handed back. This resolves both reports.</p>
                  <ul className="utility-detail-stack">
                    {visibleMatches.map((match) => <MatchCard key={match.id} match={match} itemId={item.id} userId={item.reporter.id} busy={busy} run={run} />)}
                  </ul>
                </>
              ) : !conversations.length && <p role="status">No possible matches yet.</p>}
        </div>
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
