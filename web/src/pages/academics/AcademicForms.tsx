import { useRef, useState, type FormEvent } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { academicsApi, days, textField, timeInMinutes, type Course } from './data.ts';

const maxPdfBytes = 8 * 1024 * 1024;

export function CourseOptions({ courses }: { courses: Course[] }) {
  return (
    <datalist id="academic-course-options">
      {courses.map((course) => <option key={course.id} value={course.code}>{course.title}</option>)}
    </datalist>
  );
}

interface FormProps {
  busy: boolean;
  run: (action: () => Promise<unknown>, confirmation: string) => void;
}

export function ShareNoteForm({ busy, run }: FormProps) {
  const [source, setSource] = useState('pdf');
  const [error, setError] = useState('');
  const uploaded = useRef<{ file: File; path: string } | null>(null);
  const attachment = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = source === 'pdf' ? attachment.current?.files?.[0] : undefined;
    if (source === 'pdf' && (!file || !/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf') ||
      !file.size || file.size > maxPdfBytes)) {
      setError('Choose a PDF no larger than 8 MB.');
      return;
    }
    setError('');

    run(async () => {
      let filePath: string | undefined;
      if (file) {
        if (uploaded.current?.file !== file) {
          const name = file.name.slice(0, -4).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'notes';
          const signed = await apiRequest<{ path: string; signedUrl: string }>('/api/v1/utilities/storage/signed-upload', {
            method: 'POST',
            body: JSON.stringify({ folder: 'notes', fileName: name + '.pdf' }),
          });
          const upload = new FormData();
          upload.append('cacheControl', '3600');
          upload.append('', new Blob([file], { type: 'application/pdf' }), name + '.pdf');
          const response = await fetch(signed.signedUrl, {
            method: 'PUT', body: upload, headers: { 'x-upsert': 'false' },
          });
          if (!response.ok) throw new Error('The PDF could not be uploaded. Try again or share a link.');
          uploaded.current = { file, path: signed.path };
        }
        filePath = uploaded.current.path;
      }

      return apiRequest(academicsApi + '/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: textField(data, 'title'),
          courseCode: textField(data, 'courseCode'),
          courseTitle: textField(data, 'courseTitle') || undefined,
          facultyName: textField(data, 'facultyName'),
          moduleTag: textField(data, 'moduleTag') || undefined,
          fileUrl: source === 'link' ? textField(data, 'fileUrl') : undefined,
          filePath,
        }),
      });
    }, 'Your notes are shared.');
  }

  return (
    <form className="academic-form" onSubmit={submit} aria-labelledby="academic-note-form">
      <h2 id="academic-note-form">Share notes</h2>
      <div className="academic-fields">
        <label>Note title <input name="title" required minLength={3} maxLength={160} /></label>
        <label>Faculty name <input name="facultyName" required minLength={2} maxLength={120} /></label>
        <label>Course code <input name="courseCode" list="academic-course-options" required minLength={3} maxLength={30} /></label>
        <label>Course title (optional) <input name="courseTitle" minLength={2} maxLength={160} /></label>
        <label>Module or topic (optional) <input name="moduleTag" maxLength={40} /></label>
        <label>Source
          <select value={source} onChange={(event) => { setSource(event.target.value); setError(''); }}>
            <option value="pdf">Upload PDF</option>
            <option value="link">Share a link</option>
          </select>
        </label>
        {source === 'pdf' ? (
          <label className="academic-wide">PDF file (up to 8 MB)
            <input ref={attachment} type="file" accept=".pdf,application/pdf" required />
          </label>
        ) : (
          <label className="academic-wide">Notes link
            <input name="fileUrl" type="url" required />
          </label>
        )}
      </div>
      {error && <p className="academic-error" role="alert">{error}</p>}
      <button type="submit" className="academic-button" disabled={busy}>{busy ? 'Sharing…' : 'Share notes'}</button>
    </form>
  );
}

export function StudyGroupForm({ busy, run }: FormProps) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const day = textField(data, 'dayOfWeek');
    const start = textField(data, 'startTime');
    const end = textField(data, 'endTime');
    if ((day || start || end) && (!day || !start || !end || end <= start)) {
      setError('Choose a day and an end time after the start time, or leave all three blank.');
      return;
    }
    setError('');
    run(() => apiRequest(academicsApi + '/study-groups', {
      method: 'POST',
      body: JSON.stringify({
        name: textField(data, 'name'),
        courseCode: textField(data, 'courseCode'),
        description: textField(data, 'description'),
        location: textField(data, 'location') || undefined,
        maxMembers: Number(textField(data, 'maxMembers')),
        dayOfWeek: day ? Number(day) : undefined,
        startMinute: start ? timeInMinutes(start) : undefined,
        endMinute: end ? timeInMinutes(end) : undefined,
      }),
    }), 'Your study group is posted.');
  }
  return (
    <form className="academic-form" onSubmit={submit} aria-labelledby="academic-group-form">
      <h2 id="academic-group-form">Create a study group</h2>
      <div className="academic-fields">
        <label>Group name <input name="name" required minLength={3} maxLength={120} /></label>
        <label>Course code <input name="courseCode" list="academic-course-options" required minLength={3} maxLength={30} /></label>
        <label>Meeting place (optional) <input name="location" maxLength={120} /></label>
        <label>Group size (including you) <input type="number" name="maxMembers" min={2} max={50} defaultValue={10} required /></label>
        <label>Day (optional)
          <select name="dayOfWeek">
            <option value="">To be decided</option>
            {days.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}
          </select>
        </label>
        <label>Starts (IST) <input name="startTime" type="time" min="06:00" max="23:00" /></label>
        <label>Ends (IST) <input name="endTime" type="time" min="06:00" max="23:00" /></label>
        <label className="academic-wide">What will you study? <textarea name="description" required minLength={5} maxLength={500} rows={3} /></label>
      </div>
      {error && <p className="academic-error" role="alert">{error}</p>}
      <button type="submit" className="academic-button" disabled={busy}>{busy ? 'Creating…' : 'Create group'}</button>
    </form>
  );
}
