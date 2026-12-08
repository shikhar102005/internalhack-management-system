import { useState, type ChangeEvent, type FormEvent } from 'react';
import { BookOpen, CalendarDays, Clock3, FileUp, MapPin, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../lib/api.ts';
import {
  academicsApi, clockTime, days, messageFrom, textField, useAcademicRequest,
  type Course, type Timetable, type TimetableEntry,
} from './data.ts';

function isImportedEntry(value: unknown): value is TimetableEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<TimetableEntry>;
  return typeof entry.courseCode === 'string' && entry.courseCode.trim().length >= 3 &&
    typeof entry.courseTitle === 'string' && entry.courseTitle.trim().length >= 2 &&
    typeof entry.dayOfWeek === 'number' && Number.isInteger(entry.dayOfWeek) &&
    entry.dayOfWeek >= 1 && entry.dayOfWeek <= 6 &&
    typeof entry.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.startTime) &&
    typeof entry.endTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.endTime) &&
    entry.startTime < entry.endTime &&
    [entry.slotCode, entry.roomCode, entry.facultyName].every((field) => field === undefined || typeof field === 'string');
}

interface EditorProps {
  initialSlots: Timetable['occupiedSlots'];
  courses: Course[];
  token: string;
  finish: (saved?: number) => void;
}

function TimetableEditor({ initialSlots, courses, token, finish }: EditorProps) {
  const [draft, setDraft] = useState<TimetableEntry[]>(() => initialSlots.map((slot) => ({
    courseCode: slot.course.code,
    courseTitle: slot.course.title,
    slotCode: slot.slotCode,
    dayOfWeek: slot.dayOfWeek,
    startTime: clockTime(slot.startMinute),
    endTime: clockTime(slot.endMinute),
    roomCode: slot.roomCode ?? undefined,
    facultyName: slot.facultyName ?? undefined,
  })));
  const [editing, setEditing] = useState<number>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const current = editing === undefined ? undefined : draft[editing];
  const busy = pending || importing;

  function addClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const code = textField(data, 'courseCode').toUpperCase();
    const courseTitle = textField(data, 'courseTitle') || courses.find((course) => course.code === code)?.title || code;
    const entry = {
      courseCode: code,
      courseTitle,
      slotCode: textField(data, 'slotCode') || undefined,
      dayOfWeek: Number(textField(data, 'dayOfWeek')),
      startTime: textField(data, 'startTime'),
      endTime: textField(data, 'endTime'),
      roomCode: textField(data, 'roomCode') || undefined,
      facultyName: textField(data, 'facultyName') || undefined,
    };
    if (!isImportedEntry(entry)) {
      setError('Enter a course code and an end time after the start time.');
      return;
    }
    if (editing === undefined && draft.length >= 160) {
      setError('The timetable can contain up to 160 classes.');
      return;
    }
    if (draft.some((slot, index) => index !== editing &&
      slot.courseCode.toUpperCase() === code && slot.dayOfWeek === entry.dayOfWeek &&
      slot.startTime === entry.startTime && slot.endTime === entry.endTime)) {
      setError('This class is already in the draft.');
      return;
    }
    setDraft((previous) => editing === undefined ? [...previous, entry] :
      previous.map((slot, index) => index === editing ? entry : slot));
    setEditing(undefined);
    setError('');
    setNotice(editing === undefined ? 'Class added to the draft.' : 'Class updated in the draft.');
    event.currentTarget.reset();
  }

  async function loadJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setNotice('');
    setError('');
    setImporting(true);
    try {
      if (file.size > 256_000) throw new Error('Choose a JSON file smaller than 256 KB.');
      const data: unknown = JSON.parse(await file.text());
      const imported: unknown = Array.isArray(data) ? data :
        data && typeof data === 'object' && 'slots' in data ? data.slots : undefined;
      if (!Array.isArray(imported) || !imported.length || imported.length > 160 || !imported.every(isImportedEntry)) {
        throw new Error('The JSON needs a slots array with valid course codes, days, and class times.');
      }
      const seen = new Set(imported.map((slot) =>
        JSON.stringify([slot.courseCode.trim().toUpperCase(), slot.dayOfWeek, slot.startTime, slot.endTime])));
      if (seen.size !== imported.length) throw new Error('The JSON has duplicate classes.');
      setDraft(imported);
      setEditing(undefined);
      setNotice(`Loaded ${imported.length} ${imported.length === 1 ? 'class' : 'classes'} into the draft. Save your timetable to apply the import.`);
    } catch (failure) {
      setError(failure instanceof SyntaxError ? 'This file does not contain valid JSON.' : messageFrom(failure, 'Could not read the file.'));
    } finally {
      setImporting(false);
    }
  }

  async function save() {
    if (!draft.length || busy || editing !== undefined) return;
    setError('');
    setPending(true);
    try {
      const result = await apiRequest<{ slotsSaved: number }>(academicsApi + '/timetable', {
        token, method: 'PUT', body: JSON.stringify({ slots: draft }),
      });
      finish(result.slotsSaved);
    } catch (failure) {
      setError(messageFrom(failure, 'Could not save your timetable. Try again.'));
      setPending(false);
    }
  }

  return (
    <section className="academic-form" aria-labelledby="edit-timetable-title">
      <div className="academic-row academic-spread">
        <h2 id="edit-timetable-title">Edit timetable</h2>
        <button className="academic-button academic-secondary" type="button" disabled={busy} onClick={() => finish()}>Close editor</button>
      </div>
      <p>Save a full Monday–Saturday schedule. Saving replaces the classes in your current timetable.</p>
      <div className="academic-import">
        <label><FileUp aria-hidden="true" /> Import JSON into draft
          <input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => void loadJson(event)} />
        </label>
        <details>
          <summary>JSON format</summary>
          <p>Use a <code>slots</code> array of entries like this. Days are numbered 1 (Monday) through 6 (Saturday). Times are in IST.</p>
          <pre>{JSON.stringify({ slots: [{
            courseCode: 'BCSE302L', courseTitle: 'Database Systems', dayOfWeek: 1, startTime: '08:00', endTime: '08:50',
          }] }, null, 2)}</pre>
        </details>
      </div>
      {draft.length > 0 && <ul className="academic-draft" aria-label="Timetable draft">
        {draft.map((slot, index) => (
          <li key={`${index}-${slot.courseCode}`}>
            <span><strong>{slot.courseCode}</strong> · {days[slot.dayOfWeek - 1]}, {slot.startTime}–{slot.endTime}</span>
            <div className="academic-row">
              <button type="button" className="academic-text-button" disabled={busy} onClick={() => setEditing(index)}
                aria-label={`Edit ${slot.courseCode}, ${days[slot.dayOfWeek - 1]} at ${slot.startTime}`}>Edit</button>
              <button type="button" className="academic-icon-button" disabled={busy}
                onClick={() => { setDraft((previous) => previous.filter((_, row) => row !== index)); setEditing(undefined); }}
                aria-label={`Remove ${slot.courseCode}, ${days[slot.dayOfWeek - 1]} at ${slot.startTime}`}><X /></button>
            </div>
          </li>
        ))}
      </ul>}
      <form key={editing ?? 'new'} onSubmit={addClass} aria-label={current ? 'Edit class' : 'Add class'}>
        <fieldset className="academic-fields" disabled={busy}>
          <legend>{current ? 'Edit class' : 'Add a class'}</legend>
          <label>Course code <input name="courseCode" list="academic-course-options" required minLength={3} maxLength={30} defaultValue={current?.courseCode} /></label>
          <label>Course title (optional) <input name="courseTitle" maxLength={160} defaultValue={current?.courseTitle} /></label>
          <label>Day
            <select name="dayOfWeek" defaultValue={current?.dayOfWeek ?? 1}>
              {days.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}
            </select>
          </label>
          <label>Slot code (optional) <input name="slotCode" maxLength={30} defaultValue={current?.slotCode} /></label>
          <label>Starts (IST) <input type="time" name="startTime" required defaultValue={current?.startTime} /></label>
          <label>Ends (IST) <input type="time" name="endTime" required defaultValue={current?.endTime} /></label>
          <label>Room (optional) <input name="roomCode" maxLength={80} defaultValue={current?.roomCode} /></label>
          <label>Faculty (optional) <input name="facultyName" maxLength={120} defaultValue={current?.facultyName} /></label>
          <div className="academic-row academic-wide">
            <button type="submit" className="academic-button academic-secondary">{current ? 'Update class' : 'Add class'}</button>
            {current && <button type="button" className="academic-text-button" onClick={() => setEditing(undefined)}>Cancel edit</button>}
          </div>
        </fieldset>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && <p className="academic-error" role="alert">{error}</p>}
      <button type="button" className="academic-button" disabled={!draft.length || busy || editing !== undefined} onClick={() => void save()}>
        {pending ? 'Saving…' : 'Save timetable'}
      </button>
    </section>
  );
}

export function AcademicTimetable({ token, courses }: { token?: string; courses: Course[] }) {
  const [selectedDay, setSelectedDay] = useState(0);
  const [minDuration, setMinDuration] = useState(40);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<number>();
  const request = useAcademicRequest<Timetable>(
    token ? `${academicsApi}/timetable/free-slots?includeSaturday=true&minDurationMinutes=${minDuration}` : null,
    token, revision,
  );

  if (!token) return (
    <div className="academic-state">
      <CalendarDays aria-hidden="true" />
      <h2>Your weekly timetable</h2>
      <p>Sign in to add classes and see available study windows.</p>
      <Link to="/login" className="academic-button">Sign in to use the timetable</Link>
    </div>
  );

  if (request.loading) return <p className="academic-state" role="status">Loading your timetable…</p>;
  if (request.failed || !request.data) return (
    <div className="academic-state" role="status">
      <p>Couldn’t load your timetable.</p>
      <button type="button" className="academic-button" onClick={() => setRevision((value) => value + 1)}>Try again</button>
    </div>
  );

  const timetable = request.data;
  if (editing) return (
    <TimetableEditor initialSlots={timetable.occupiedSlots} courses={courses} token={token} finish={(count) => {
      setEditing(false);
      if (count !== undefined) {
        setSaved(count);
        setRevision((value) => value + 1);
      }
    }} />
  );

  return (
    <>
      {saved !== undefined && <p className="academic-feedback" role="status">Saved {saved} {saved === 1 ? 'class' : 'classes'} to your timetable.</p>}
      <div className="academic-toolbar academic-spread">
        {timetable.hasTimetable ? (
          <div className="academic-row">
            <label className="academic-select"><span className="sr-only">Show day</span>
              <select value={selectedDay} onChange={(event) => setSelectedDay(Number(event.target.value))}>
                <option value={0}>All days</option>
                {days.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}
              </select>
            </label>
            <label className="academic-select">Min. free time
              <select value={minDuration} onChange={(event) => setMinDuration(Number(event.target.value))}>
                {[15, 30, 40, 60, 90].map((duration) => <option key={duration} value={duration}>{duration} min</option>)}
              </select>
            </label>
          </div>
        ) : <h2 className="academic-subtitle">Set up your timetable</h2>}
        <button type="button" className="academic-button" onClick={() => { setEditing(true); setSaved(undefined); }}>
          {timetable.hasTimetable ? 'Edit timetable' : 'Add classes'}
        </button>
      </div>
      {!timetable.hasTimetable ? (
        <p className="academic-state">Add classes manually or import a timetable JSON file to find free slots.</p>
      ) : (
        <div className="academic-week">
          {days.map((day, index) => {
            const dayNumber = index + 1;
            if (selectedDay && selectedDay !== dayNumber) return null;
            const classes = timetable.occupiedSlots.filter((slot) => slot.dayOfWeek === dayNumber);
            const windows = timetable.freeSlots.filter((slot) => slot.dayOfWeek === dayNumber);
            const entries = [
              ...classes.map((slot) => ({ kind: 'class' as const, slot, time: slot.startMinute })),
              ...windows.map((slot) => ({ kind: 'free' as const, slot, time: slot.startMinute })),
            ].sort((a, b) => a.time - b.time);
            return (
              <section key={day} className="academic-day" aria-labelledby={`academic-day-${index}`}>
                <h2 id={`academic-day-${index}`}>{day}</h2>
                {!entries.length && <p className="academic-day-empty">No classes or free windows for this day.</p>}
                <ul>
                  {entries.map((entry) => {
                    if (entry.kind === 'class') {
                      const { slot } = entry;
                      return (
                        <li className="academic-slot" key={slot.id}>
                          <span className="academic-slot-time"><BookOpen aria-hidden="true" />{clockTime(slot.startMinute)}–{clockTime(slot.endMinute)}</span>
                          <div>
                            <strong>{slot.course.code} · {slot.course.title}</strong>
                            {(slot.roomCode || slot.facultyName) && <p>{[slot.roomCode, slot.facultyName].filter(Boolean).join(' · ')}</p>}
                          </div>
                        </li>
                      );
                    }
                    const { slot } = entry;
                    const suggestions = slot.suggestedStudyGroups.length || slot.suggestedFacilities.length;
                    return (
                      <li className="academic-slot academic-free" key={`free-${slot.startMinute}`}>
                        <span className="academic-slot-time"><Clock3 aria-hidden="true" />{slot.startLabel}–{slot.endLabel}</span>
                        <div>
                          <strong>{slot.durationMinutes} min free</strong>
                          {Boolean(suggestions) && <details>
                            <summary>Study suggestions</summary>
                            <ul>
                              {slot.suggestedStudyGroups.map((group) => (
                                <li key={group.id}><Link to={`?view=groups&group=${encodeURIComponent(group.id)}`}>{group.name}</Link></li>
                              ))}
                              {slot.suggestedFacilities.map((place) => (
                                <li key={place.id}><MapPin aria-hidden="true" />{place.name} · {place.locationText}</li>
                              ))}
                            </ul>
                          </details>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {!windows.length && classes.length > 0 && <p className="academic-day-empty">No gaps of at least {minDuration} minutes.</p>}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
