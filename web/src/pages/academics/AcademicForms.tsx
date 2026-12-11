import { useRef, useState, type FormEvent } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { academicsApi, days, textField, timeInMinutes, type Course } from './data.ts';

const maxNoteBytes = 8 * 1024 * 1024;
const noteExtensionPattern = /\.(pdf|pptx?|docx?|xlsx?|txt|md|csv)$/i;
const noteAcceptList = '.pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.txt,.md,.csv';
const mimeByExtension: Record<string, string> = {
  pdf: 'application/pdf',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
};

interface FormProps {
  busy: boolean;
  courses?: Course[];
  vtopCourses?: Course[];
  run: (action: () => Promise<unknown>, confirmation: string) => void;
}

export function distinctCourseTitle(course: { code: string; title?: string | null }) {
  const title = course.title?.trim() ?? '';
  return title && title.toUpperCase() !== course.code.trim().toUpperCase() ? title : '';
}

function VtopCourseQuickPick({
  vtopCourses,
  onSelect,
}: {
  vtopCourses: Course[];
  onSelect: (course: Course) => void;
}) {
  if (!vtopCourses.length) return null;
  return (
    <div className="academic-vtop-picks academic-wide" aria-label="Courses from VTOP">
      <span className="academic-muted">From VTOP:</span>
      {vtopCourses.map((course) => (
        <button
          key={course.code}
          type="button"
          className="academic-chip-button"
          title={course.title}
          onClick={() => onSelect(course)}
        >
          {course.code}
        </button>
      ))}
    </div>
  );
}

export function ShareNoteForm({ busy, courses = [], vtopCourses = [], run }: FormProps) {
  const [source, setSource] = useState('file');
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [error, setError] = useState('');
  const uploaded = useRef<{ file: File; path: string } | null>(null);
  const attachment = useRef<HTMLInputElement>(null);

  function handleCodeChange(next: string) {
    setCourseCode(next);
    const match = [...vtopCourses, ...courses].find(
      (entry) => entry.code.toUpperCase() === next.trim().toUpperCase()
    );
    const distinct = match ? distinctCourseTitle(match) : '';
    if (distinct && !courseTitle.trim()) {
      setCourseTitle(distinct);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = source === 'file' ? attachment.current?.files?.[0] : undefined;
    const extMatch = file?.name.match(noteExtensionPattern);
    if (source === 'file' && (!file || !extMatch || !file.size || file.size > maxNoteBytes)) {
      setError('Choose a PDF, PPT, PPTX, DOC, DOCX, XLS, XLSX, TXT, MD, or CSV file up to 8 MB.');
      return;
    }
    setError('');

    run(async () => {
      let filePath: string | undefined;
      if (file && extMatch) {
        if (uploaded.current?.file !== file) {
          const ext = extMatch[1]!.toLowerCase();
          const stem = file.name.slice(0, -(ext.length + 1)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'notes';
          const fileName = `${stem}.${ext}`;
          const mimeType = file.type || mimeByExtension[ext] || 'application/octet-stream';
          const signed = await apiRequest<{ path: string; signedUrl: string }>('/api/v1/utilities/storage/signed-upload', {
            method: 'POST',
            body: JSON.stringify({ folder: 'notes', fileName }),
          });
          const upload = new FormData();
          upload.append('cacheControl', '3600');
          upload.append('', new Blob([file], { type: mimeType }), fileName);
          const response = await fetch(signed.signedUrl, {
            method: 'PUT', body: upload, headers: { 'x-upsert': 'false' },
          });
          if (!response.ok) throw new Error('The notes file could not be uploaded. Try again or share a link.');
          uploaded.current = { file, path: signed.path };
        }
        filePath = uploaded.current.path;
      }

      return apiRequest(academicsApi + '/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: textField(data, 'title'),
          courseCode: courseCode.trim(),
          courseTitle: courseTitle.trim() || undefined,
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
        <label>Course code
          <input
            name="courseCode"
            value={courseCode}
            onChange={(event) => handleCodeChange(event.target.value)}
            placeholder="e.g., BCSE302L"
            required
            minLength={3}
            maxLength={30}
          />
        </label>
        <label>Course name (optional)
          <input
            name="courseTitle"
            value={courseTitle}
            onChange={(event) => setCourseTitle(event.target.value)}
            placeholder="e.g., Principles of Sociology"
            minLength={2}
            maxLength={160}
          />
        </label>
        <VtopCourseQuickPick
          vtopCourses={vtopCourses}
          onSelect={(course) => {
            setCourseCode(course.code);
            const distinct = distinctCourseTitle(course);
            if (distinct) setCourseTitle(distinct);
          }}
        />
        <label>Module or topic (optional) <input name="moduleTag" maxLength={40} /></label>
        <label>Source
          <select value={source} onChange={(event) => { setSource(event.target.value); setError(''); }}>
            <option value="file">Upload file (PDF, PPTX, Word, etc.)</option>
            <option value="link">Share a link</option>
          </select>
        </label>
        {source === 'file' ? (
          <label className="academic-wide">Notes file (PDF, PPTX, Word, etc. up to 8 MB)
            <input ref={attachment} type="file" accept={noteAcceptList} required />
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

export function EditNoteForm({
  note,
  busy,
  onSave,
  onCancel,
}: {
  note: {
    id: string;
    title: string;
    facultyName: string;
    moduleTag: string | null;
    course: { code: string; title: string };
  };
  busy: boolean;
  onSave: (payload: {
    title: string;
    facultyName: string;
    courseCode: string;
    courseTitle?: string;
    moduleTag: string | null;
  }) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(note.title);
  const [facultyName, setFacultyName] = useState(note.facultyName);
  const [courseCode, setCourseCode] = useState(note.course.code);
  const [courseTitle, setCourseTitle] = useState(() => distinctCourseTitle(note.course));
  const [moduleTag, setModuleTag] = useState(note.moduleTag ?? '');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      title: title.trim(),
      facultyName: facultyName.trim(),
      courseCode: courseCode.trim().toUpperCase(),
      courseTitle: courseTitle.trim() || undefined,
      moduleTag: moduleTag.trim() || null,
    });
  }

  return (
    <form className="academic-form" onSubmit={handleSubmit} aria-label={`Edit ${note.title}`}>
      <div className="academic-fields">
        <label>Note title <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={160} /></label>
        <label>Faculty name <input value={facultyName} onChange={(e) => setFacultyName(e.target.value)} required minLength={2} maxLength={120} /></label>
        <label>Course code <input value={courseCode} onChange={(e) => setCourseCode(e.target.value)} required minLength={3} maxLength={30} /></label>
        <label>
          Course name
          <input
            value={courseTitle}
            onChange={(e) => setCourseTitle(e.target.value)}
            placeholder="e.g., Principles of Sociology"
            minLength={2}
            maxLength={160}
          />
        </label>
        <label className="academic-wide">Module or topic (optional)
          <input value={moduleTag} onChange={(e) => setModuleTag(e.target.value)} maxLength={40} />
        </label>
      </div>
      <div className="academic-row">
        <button type="submit" className="academic-button" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        <button type="button" className="academic-button academic-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function StudyGroupForm({ busy, courses = [], vtopCourses = [], run }: FormProps) {
  const [courseCode, setCourseCode] = useState('');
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
    const normalized = courseCode.trim().toUpperCase();
    const matched = [...vtopCourses, ...courses].find(
      (entry) => entry.code.toUpperCase() === normalized
    );
    run(() => apiRequest(academicsApi + '/study-groups', {
      method: 'POST',
      body: JSON.stringify({
        name: textField(data, 'name'),
        courseCode: courseCode.trim(),
        courseTitle: matched?.title,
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
        <label>Course code
          <input
            name="courseCode"
            value={courseCode}
            onChange={(event) => setCourseCode(event.target.value)}
            placeholder="e.g., BCSE302L"
            required
            minLength={3}
            maxLength={30}
          />
        </label>
        <VtopCourseQuickPick
          vtopCourses={vtopCourses}
          onSelect={(course) => setCourseCode(course.code)}
        />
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
