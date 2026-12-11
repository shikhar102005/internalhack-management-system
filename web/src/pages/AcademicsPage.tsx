import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, Pencil, Search, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardPages } from '../components/DashboardPage.tsx';
import { usePageLog } from '../components/PageLog.tsx';
import { apiRequest, getStoredSession, vtopFeedsEndpoint } from '../lib/api.ts';
import { distinctCourseTitle, EditNoteForm, ShareNoteForm } from './academics/AcademicForms.tsx';
import { AcademicTimetable } from './academics/AcademicTimetable.tsx';
import { VtopAcademicCalendar } from './academics/VtopAcademicCalendar.tsx';
import { AttachVtopTimetable, usePrivateTimetable, VtopTimetable } from './academics/VtopTimetable.tsx';
import { academicsApi, messageFrom, safeNoteLink, useAcademicRequest, type Course, type Note } from './academics/data.ts';
import './academics/academics.css';

const views = [
  { id: 'notes', label: 'Shared notes', icon: BookOpen },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
] as const;
type AcademicView = typeof views[number]['id'];

function TimetableTab({ accountId, token, courses }: { accountId: string; token?: string; courses: Course[] }) {
  const { accessKey, attachKey, finishAttachment, forget, local } = usePrivateTimetable(accountId);
  const [manual, setManual] = useState(false);
  if (manual) return <>
    <button type="button" className="academic-button academic-secondary" onClick={() => setManual(false)}>Back to VTOP timetable</button>
    <AcademicTimetable token={token} courses={courses} />
  </>;
  if (token && attachKey) return <AttachVtopTimetable key={attachKey} credential={token} privateKey={attachKey} onFinish={finishAttachment} />;
  if (accessKey) return <VtopTimetable key={accessKey} credential={accessKey} onClose={forget} />;
  if (token) return <>
    <VtopTimetable credential={token} account local={local} />
    <button type="button" className="academic-text-button" onClick={() => setManual(true)}>Edit a timetable in VITSY</button>
  </>;
  return <AcademicTimetable token={token} courses={courses} />;
}

export function AcademicsPage() {
  const [params, setParams] = useSearchParams();
  const view = views.find(({ id }) => id === params.get('view'))?.id ?? 'notes';
  const [session, setSession] = useState(getStoredSession);
  const [search, setSearch] = useState('');
  const [course, setCourse] = useState('');
  const [faculty, setFaculty] = useState('');
  const [openForm, setOpenForm] = useState(false);
  const [pending, setPending] = useState<string>();
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const log = usePageLog();
  const [revision, setRevision] = useState(0);
  const [recentCutoff, setRecentCutoff] = useState(() => Date.now() - 10 * 60 * 1000);
  const token = session?.accessToken;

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
    if (view !== 'notes' || openForm) return;
    const refreshNotes = () => {
      if (document.visibilityState !== 'visible') return;
      setRecentCutoff(Date.now() - 10 * 60 * 1000);
      setRevision((value) => value + 1);
    };
    const timer = window.setInterval(refreshNotes, 15_000);
    window.addEventListener('focus', refreshNotes);
    document.addEventListener('visibilitychange', refreshNotes);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshNotes);
      document.removeEventListener('visibilitychange', refreshNotes);
    };
  }, [view, openForm]);

  const notesFeed = useAcademicRequest<{ notes: Note[] }>(view === 'notes' ? academicsApi + '/notes' : null, token, revision);
  const coursesFeed = useAcademicRequest<{ courses: Course[] }>(view !== 'calendar' ? academicsApi + '/courses' : null, token, revision);
  const vtopFeed = useAcademicRequest<{
    timetable?: {
      snapshot?: {
        slots?: Array<{ courseCode?: string; courseTitle?: string }>;
      } | null;
    };
  }>(token && view === 'notes' ? vtopFeedsEndpoint : null, token, revision);

  function changeView(next: AcademicView) {
    setParams(next === 'notes' ? {} : { view: next });
    setSearch('');
    setCourse('');
    setFaculty('');
    setOpenForm(false);
    setEditingNoteId(null);
    setConfirmDeleteId(null);
  }

  async function runAction(key: string, action: () => Promise<unknown>, confirmation: string) {
    if (pending || !session) return;
    setPending(key);
    try {
      await action();
      if (key === 'create') {
        setOpenForm(false);
        setSearch('');
        setCourse('');
        setFaculty('');
        setRecentCutoff(Date.now() - 10 * 60 * 1000);
      }
      if (key.startsWith('edit:')) {
        setEditingNoteId(null);
      }
      if (key.startsWith('delete:')) {
        setConfirmDeleteId(null);
      }
      log({ text: confirmation });
      setRevision((value) => value + 1);
    } catch (failure) {
      log({ text: messageFrom(failure, 'That action could not be completed. Try again.'), error: true });
    } finally {
      setPending(undefined);
    }
  }

  const normal = (value?: string | null) => value?.toLowerCase() ?? '';
  const matchesCourse = (entry: Course) => normal(entry.code).includes(normal(course.trim()));
  const matchesSearch = (...fields: (string | null | undefined)[]) =>
    fields.some((value) => normal(value).includes(normal(search.trim())));
  const catalogCourses = coursesFeed.data?.courses ?? [];
  const vtopCourses: Course[] = (() => {
    const slots = vtopFeed.data?.timetable?.snapshot?.slots ?? [];
    const seen = new Map<string, Course>();
    for (const slot of slots) {
      const code = slot.courseCode?.trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.set(code, { id: `vtop-${code}`, code, title: slot.courseTitle?.trim() || code });
    }
    return [...seen.values()];
  })();
  const courses = (() => {
    const merged = new Map<string, Course>();
    for (const entry of [...catalogCourses, ...vtopCourses]) {
      const code = entry.code.toUpperCase();
      if (!merged.has(code)) merged.set(code, entry);
    }
    return [...merged.values()];
  })();
  const notes = (notesFeed.data?.notes ?? []).filter((note) => matchesCourse(note.course) &&
    normal(note.facultyName).includes(normal(faculty.trim())) &&
    matchesSearch(note.title, note.moduleTag, note.course.title, note.course.code));

  return (
    <div className="vitsy academics-workspace">
      <div className="academic-stage">
        <header className="academic-header">
          <div className="academic-title-panel">
            <h1>Academics</h1>
            <p>Study together at VIT</p>
          </div>
          <div className="academic-plan-panel">
            <h2><CalendarDays aria-hidden="true" /> Weekly planner</h2>
            <p>See your classes and find a free window to study.</p>
            <button type="button" className="academic-button" onClick={() => {
              changeView('timetable');
              document.getElementById('academic-tools')?.scrollIntoView({ block: 'start' });
            }}>Open timetable <ArrowDown aria-hidden="true" /></button>
          </div>
        </header>

        <section id="academic-tools" className="academic-tools" aria-label="Academic tools">
          <nav className="academic-tabs" aria-label="Academics sections">
            {views.map(({ id, label, icon: Icon }) => (
              <button type="button" key={id} className={`academic-tab academic-tab-${id}`}
                aria-current={view === id ? 'page' : undefined} onClick={() => changeView(id)}>
                <Icon aria-hidden="true" />{label}
              </button>
            ))}
          </nav>

          <div className={`academic-board academic-board-${view}`}>
            {view === 'timetable' ? (
              <TimetableTab key={session?.user.id ?? 'guest'} accountId={session?.user.id ?? 'guest'} token={token} courses={courses} />
            ) : view === 'calendar' ? (
              <VtopAcademicCalendar key={session?.user.id ?? 'guest'} token={token} />
            ) : (
              <>
                <div className="academic-toolbar">
                  <label className="academic-search">
                    <Search aria-hidden="true" />
                    <span className="sr-only">Search notes</span>
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search notes or topics…" />
                  </label>
                  <label className="academic-filter">
                    <span className="sr-only">Filter by course code</span>
                    <input value={course} onChange={(event) => setCourse(event.target.value)} placeholder="Course code" />
                  </label>
                  <label className="academic-filter">
                    <span className="sr-only">Filter by faculty</span>
                    <input value={faculty} onChange={(event) => setFaculty(event.target.value)} placeholder="Faculty" />
                  </label>
                  {session ? (
                    <button type="button" className="academic-button" aria-expanded={openForm}
                      onClick={() => setOpenForm((value) => !value)}>
                      Share notes
                    </button>
                  ) : (
                    <Link to="/login" className="academic-button">
                      Sign in to share
                    </Link>
                  )}
                </div>

                {vtopCourses.length > 0 && !openForm && (
                  <div className="academic-vtop-picks" aria-label="Filter by your VTOP courses">
                    <span className="academic-muted">VTOP courses:</span>
                    {vtopCourses.map((entry) => (
                      <button
                        key={entry.code}
                        type="button"
                        className={`academic-chip-button${course.trim().toUpperCase() === entry.code ? ' is-active' : ''}`}
                        title={entry.title}
                        onClick={() => setCourse(course.trim().toUpperCase() === entry.code ? '' : entry.code)}
                      >
                        {entry.code}
                      </button>
                    ))}
                  </div>
                )}

                {session && openForm && (
                  <ShareNoteForm busy={Boolean(pending)} courses={courses} vtopCourses={vtopCourses}
                    run={(action, confirmation) => void runAction('create', action, confirmation)} />
                )}
                {notesFeed.loading ? (
                  <p className="academic-state" role="status">Loading notes…</p>
                ) : notesFeed.failed ? (
                  <div className="academic-state" role="status">
                    <p>Couldn’t load notes.</p>
                    <button type="button" className="academic-button academic-secondary" onClick={() => setRevision((value) => value + 1)}>Try again</button>
                  </div>
                ) : (
                  <div>
                    {notes.length === 0 &&
                      <p className="academic-state academic-wide">{search || course || faculty ? 'No notes match your filters.' : 'No notes have been shared yet.'}</p>}
                    {!openForm && <DashboardPages key={search + course + faculty} items={notes} label="Note" limit={2} renderItem={(note) => {
                      const href = safeNoteLink(note.fileUrl);
                      const upvoted = Boolean(session && note.upvoted);
                      const isNew = Boolean(note.createdAt && new Date(note.createdAt).getTime() >= recentCutoff);
                      const courseTitle = distinctCourseTitle(note.course);
                      const courseLabel = courseTitle ? `${note.course.code} · ${courseTitle}` : note.course.code;
                      const isOwner = Boolean(session && note.uploader.id === session.user.id);
                      return (
                        <article className="academic-card" key={note.id}>
                          <div className="academic-card-header">
                            <div className="academic-card-icon"><BookOpen aria-hidden="true" /></div>
                            <div>
                              <span className="academic-course">
                                {courseLabel}
                                {isNew && <span className="academic-chip-button is-active" style={{ marginLeft: '0.45rem' }}>New</span>}
                              </span>
                              <h2>{note.title}</h2>
                            </div>
                          </div>
                          <p><strong>Faculty</strong> {note.facultyName}</p>
                          {note.moduleTag && <p><strong>Topic</strong> {note.moduleTag}</p>}
                          <p className="academic-muted">Shared by {note.uploader.fullName}</p>
                          <footer className="academic-row academic-spread">
                            {href ? (
                              <a className="academic-button" href={href} target="_blank" rel="noopener noreferrer">
                                {href.startsWith('/') ? 'Download notes' : 'Open notes'} <ArrowUpRight aria-hidden="true" />
                              </a>
                            ) : <span>Attachment unavailable</span>}
                            <div className="academic-row">
                              {isOwner && editingNoteId !== note.id && (
                                <button
                                  className="academic-button academic-secondary"
                                  type="button"
                                  aria-label={`Edit ${note.title}`}
                                  disabled={Boolean(pending)}
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    setEditingNoteId(note.id);
                                  }}
                                >
                                  <Pencil aria-hidden="true" /> Edit
                                </button>
                              )}
                              {isOwner && confirmDeleteId !== note.id && (
                                <button
                                  className="academic-button academic-secondary"
                                  type="button"
                                  aria-label={`Delete ${note.title}`}
                                  disabled={Boolean(pending)}
                                  onClick={() => {
                                    setEditingNoteId(null);
                                    setConfirmDeleteId(note.id);
                                  }}
                                >
                                  <Trash2 aria-hidden="true" /> Delete
                                </button>
                              )}
                              {session ? (
                                <button className="academic-button academic-secondary" type="button" aria-pressed={upvoted}
                                  aria-label={`${upvoted ? 'Remove upvote for' : 'Upvote'} ${note.title}`}
                                  disabled={Boolean(pending)} onClick={() => void runAction(note.id, () =>
                                    apiRequest(`${academicsApi}/notes/${note.id}/upvote`, {
                                      method: 'POST', body: JSON.stringify({ upvoted: !upvoted }),
                                    }), upvoted ? 'Upvote removed.' : 'Note upvoted.')}>
                                  <ArrowUp aria-hidden="true" />{pending === note.id ? 'Saving…' : note.upvoteCount}
                                </button>
                              ) : <span className="academic-muted">{note.upvoteCount} {note.upvoteCount === 1 ? 'upvote' : 'upvotes'}</span>}
                            </div>
                          </footer>
                          {isOwner && editingNoteId === note.id && (
                            <EditNoteForm
                              note={note}
                              busy={pending === `edit:${note.id}`}
                              onCancel={() => setEditingNoteId(null)}
                              onSave={(payload) => void runAction(`edit:${note.id}`, () =>
                                apiRequest(`${academicsApi}/notes/${note.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify(payload),
                                }), 'Shared note updated.')}
                            />
                          )}
                          {isOwner && confirmDeleteId === note.id && (
                            <div className="academic-row academic-spread" role="group" aria-label={`Confirm delete ${note.title}`}>
                              <span className="academic-muted">Delete this note for everyone?</span>
                              <div className="academic-row">
                                <button
                                  type="button"
                                  className="academic-button"
                                  disabled={Boolean(pending)}
                                  onClick={() => void runAction(`delete:${note.id}`, () =>
                                    apiRequest(`${academicsApi}/notes/${note.id}`, { method: 'DELETE' }),
                                  'Shared note deleted.')}
                                >
                                  {pending === `delete:${note.id}` ? 'Deleting…' : 'Confirm delete'}
                                </button>
                                <button
                                  type="button"
                                  className="academic-button academic-secondary"
                                  disabled={Boolean(pending)}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    }} />}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
