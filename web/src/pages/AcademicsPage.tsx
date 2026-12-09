import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, Clock3, MapPin, Search, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DashboardPages } from '../components/DashboardPage.tsx';
import { apiRequest, getStoredSession } from '../lib/api.ts';
import { CourseOptions, ShareNoteForm, StudyGroupForm } from './academics/AcademicForms.tsx';
import { AcademicTimetable } from './academics/AcademicTimetable.tsx';
import { AttachVtopTimetable, usePrivateTimetable, VtopTimetable } from './academics/VtopTimetable.tsx';
import { academicsApi, clockTime, days, messageFrom, safeNoteLink, useAcademicRequest, type Course, type Group, type Note } from './academics/data.ts';
import './academics/academics.css';

const views = [
  { id: 'notes', label: 'Shared notes', icon: BookOpen },
  { id: 'groups', label: 'Study groups', icon: Users },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays },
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
    {local ? <VtopTimetable credential={token} account /> :
      <div className="academic-state"><h2>My VTOP timetable</h2><p>Connect to VTOP from VITSY running on your computer.</p></div>}
    <button type="button" className="academic-text-button" onClick={() => setManual(true)}>Edit a timetable in VITSY</button>
  </>;
  return <AcademicTimetable token={token} courses={courses} />;
}

interface Feedback { text: string; error?: boolean }

export function AcademicsPage() {
  const [params, setParams] = useSearchParams();
  const view = views.find(({ id }) => id === params.get('view'))?.id ?? 'notes';
  const selectedGroup = view === 'groups' ? params.get('group') : null;
  const [session, setSession] = useState(getStoredSession);
  const [search, setSearch] = useState('');
  const [course, setCourse] = useState('');
  const [faculty, setFaculty] = useState('');
  const [openForm, setOpenForm] = useState<'notes' | 'groups'>();
  const [pending, setPending] = useState<string>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [revision, setRevision] = useState(0);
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

  const notesFeed = useAcademicRequest<{ notes: Note[] }>(academicsApi + '/notes', token, revision);
  const groupsFeed = useAcademicRequest<{ groups: Group[] }>(academicsApi + '/study-groups', token, revision);
  const coursesFeed = useAcademicRequest<{ courses: Course[] }>(academicsApi + '/courses', token, revision);

  function changeView(next: AcademicView) {
    setParams(next === 'notes' ? {} : { view: next });
    setSearch('');
    setCourse('');
    setFaculty('');
    setOpenForm(undefined);
    setFeedback(undefined);
  }

  async function runAction(key: string, action: () => Promise<unknown>, confirmation: string) {
    if (pending || !session) return;
    setPending(key);
    setFeedback(undefined);
    try {
      await action();
      if (key === 'create') setOpenForm(undefined);
      setFeedback({ text: confirmation });
      setRevision((value) => value + 1);
    } catch (failure) {
      setFeedback({ text: messageFrom(failure, 'That action could not be completed. Try again.'), error: true });
    } finally {
      setPending(undefined);
    }
  }

  const normal = (value?: string | null) => value?.toLowerCase() ?? '';
  const matchesCourse = (entry: Course) => normal(entry.code).includes(normal(course.trim()));
  const matchesSearch = (...fields: (string | null | undefined)[]) =>
    fields.some((value) => normal(value).includes(normal(search.trim())));
  const courses = coursesFeed.data?.courses ?? [];
  const notes = (notesFeed.data?.notes ?? []).filter((note) => matchesCourse(note.course) &&
    normal(note.facultyName).includes(normal(faculty.trim())) &&
    matchesSearch(note.title, note.moduleTag, note.course.title, note.course.code));
  const groups = (groupsFeed.data?.groups ?? []).filter((group) => selectedGroup ? group.id === selectedGroup :
    matchesCourse(group.course) && matchesSearch(group.name, group.description, group.course.title, group.course.code));
  const activeFeed = view === 'notes' ? notesFeed : groupsFeed;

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
            <CourseOptions courses={courses} />
            {view === 'timetable' ? (
              <TimetableTab key={session?.user.id ?? 'guest'} accountId={session?.user.id ?? 'guest'} token={token} courses={courses} />
            ) : (
              <>
                <div className="academic-toolbar">
                  {selectedGroup ? (
                    <button className="academic-button academic-secondary" type="button" onClick={() => changeView('groups')}>
                      Browse all study groups
                    </button>
                  ) : (
                    <>
                      <label className="academic-search">
                        <Search aria-hidden="true" />
                        <span className="sr-only">Search {view === 'notes' ? 'notes' : 'study groups'}</span>
                        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
                          placeholder={view === 'notes' ? 'Search notes or topics…' : 'Search study groups…'} />
                      </label>
                      <label className="academic-filter">
                        <span className="sr-only">Filter by course code</span>
                        <input list="academic-course-options" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="Course code" />
                      </label>
                      {view === 'notes' && (
                        <label className="academic-filter">
                          <span className="sr-only">Filter by faculty</span>
                          <input value={faculty} onChange={(event) => setFaculty(event.target.value)} placeholder="Faculty" />
                        </label>
                      )}
                      {session ? (
                        <button type="button" className="academic-button" aria-expanded={openForm === view}
                          onClick={() => setOpenForm(openForm === view ? undefined : view)}>
                          {view === 'notes' ? 'Share notes' : 'Create group'}
                        </button>
                      ) : (
                        <Link to="/login" className="academic-button">
                          {view === 'notes' ? 'Sign in to share' : 'Sign in to create a group'}
                        </Link>
                      )}
                    </>
                  )}
                </div>

                {session && openForm === 'notes' && view === 'notes' && (
                  <ShareNoteForm busy={Boolean(pending)}
                    run={(action, confirmation) => void runAction('create', action, confirmation)} />
                )}
                {session && openForm === 'groups' && view === 'groups' && (
                  <StudyGroupForm busy={Boolean(pending)}
                    run={(action, confirmation) => void runAction('create', action, confirmation)} />
                )}
                {feedback && (
                  <p className={`academic-feedback${feedback.error ? ' academic-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
                    {feedback.text}
                  </p>
                )}
                {activeFeed.loading ? (
                  <p className="academic-state" role="status">Loading {view === 'notes' ? 'notes' : 'study groups'}…</p>
                ) : activeFeed.failed ? (
                  <div className="academic-state" role="status">
                    <p>Couldn’t load {view === 'notes' ? 'notes' : 'study groups'}.</p>
                    <button type="button" className="academic-button academic-secondary" onClick={() => setRevision((value) => value + 1)}>Try again</button>
                  </div>
                ) : (
                  <div>
                    {view === 'notes' && notes.length === 0 &&
                      <p className="academic-state academic-wide">{search || course || faculty ? 'No notes match your filters.' : 'No notes have been shared yet.'}</p>}
                    {view === 'groups' && groups.length === 0 &&
                      <p className="academic-state academic-wide">
                        {selectedGroup ? 'This study group is no longer listed.' : search || course ? 'No groups match your filters.' : 'No study groups have been posted yet.'}
                      </p>}
                    {!openForm && view === 'notes' && <DashboardPages key={search + course + faculty} items={notes} label="Note" limit={2} renderItem={(note) => {
                      const href = safeNoteLink(note.fileUrl);
                      const upvoted = Boolean(session && note.upvoted);
                      return (
                        <article className="academic-card" key={note.id}>
                          <div className="academic-card-header">
                            <div className="academic-card-icon"><BookOpen aria-hidden="true" /></div>
                            <div>
                              <span className="academic-course">{note.course.code} · {note.course.title}</span>
                              <h2>{note.title}</h2>
                            </div>
                          </div>
                          <p><strong>Faculty</strong> {note.facultyName}</p>
                          {note.moduleTag && <p><strong>Topic</strong> {note.moduleTag}</p>}
                          <p className="academic-muted">Shared by {note.uploader.fullName}</p>
                          <footer className="academic-row academic-spread">
                            {href ? (
                              <a className="academic-button" href={href} target="_blank" rel="noopener noreferrer">
                                {href.startsWith('/') ? 'Download PDF' : 'Open notes'} <ArrowUpRight aria-hidden="true" />
                              </a>
                            ) : <span>Attachment unavailable</span>}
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
                          </footer>
                        </article>
                      );
                    }} />}
                    {!openForm && view === 'groups' && <DashboardPages key={search + course + (selectedGroup ?? '')} items={groups} label="Study group" limit={2} renderItem={(group) => {
                      const joined = session && (group.hasJoined || session.user.id === group.creator?.id);
                      const full = group._count.members >= group.maxMembers;
                      return (
                        <article className="academic-card academic-group" key={group.id}>
                          <div className="academic-card-header">
                            <div className="academic-card-icon"><Users aria-hidden="true" /></div>
                            <div>
                              <span className="academic-course">{group.course.code} · {group.course.title}</span>
                              <h2>{group.name}</h2>
                            </div>
                          </div>
                          <p>{group.description}</p>
                          <p className="academic-meta"><Clock3 aria-hidden="true" />
                            {group.dayOfWeek && group.startMinute !== null && group.endMinute !== null
                              ? `${days[group.dayOfWeek - 1]} · ${clockTime(group.startMinute)}–${clockTime(group.endMinute)} IST`
                              : 'Meeting time to be decided'}
                          </p>
                          {group.location && <p className="academic-meta"><MapPin aria-hidden="true" />{group.location}</p>}
                          <footer className="academic-row academic-spread">
                            <span className="academic-muted">{group._count.members} of {group.maxMembers} members</span>
                            {joined ? <span className="academic-confirmed">Joined</span> : full ? <span className="academic-muted">Group full</span> : session ? (
                              <button className="academic-button" type="button" disabled={Boolean(pending)}
                                onClick={() => void runAction(group.id, () =>
                                  apiRequest(`${academicsApi}/study-groups/${group.id}/join`, { method: 'POST' }),
                                'You joined the group.')}>
                                {pending === group.id ? 'Joining…' : 'Join group'}
                              </button>
                            ) : <Link to="/login" className="academic-button">Sign in to join</Link>}
                          </footer>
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
