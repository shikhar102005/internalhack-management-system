import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveStoredSession } from '../lib/api.ts';
import { AcademicsPage } from '../pages/AcademicsPage.tsx';
import type { TimetableEntry } from '../pages/academics/data.ts';

const api = '/api/v1/academics';
const course = { id: 'course-1', code: 'BCSE302L', title: 'Database Systems' };
const uploader = { id: 'peer', fullName: 'Student One' };

function signIn() {
  saveStoredSession({
    accessToken: 'test-token', refreshToken: 'test-refresh',
    user: { id: 'student', fullName: 'Test Student', vitEmail: 'test@vitstudent.ac.in', role: 'STUDENT' },
  });
}
function renderAcademics(route = '/dashboard/academics') {
  return render(<MemoryRouter initialEntries={[route]}><AcademicsPage /></MemoryRouter>);
}
function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => saveStoredSession(null));

describe('Academics page', () => {
  it('filters notes by faculty and sends an explicit upvote state', async () => {
    signIn();
    let upvoted = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, init) => {
      if (path === api + '/notes/note-1/upvote') {
        upvoted = JSON.parse(String(init?.body)).upvoted;
        return json({ upvoted, upvoteCount: Number(upvoted) });
      }
      if (path === api + '/notes') return json({ notes: [
        { id: 'note-1', title: 'Indexing', facultyName: 'Prof. Roy', course, uploader, upvoted,
          upvoteCount: Number(upvoted), fileUrl: 'https://example.test/indexing' },
        { id: 'note-2', title: 'SQL joins', facultyName: 'Prof. Nair', course, uploader, upvoteCount: 0 },
      ] });
      return json({ courses: [course], groups: [] });
    });
    renderAcademics();
    expect(await screen.findByRole('heading', { name: 'Indexing' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by faculty'), { target: { value: 'roy' } });
    expect(screen.queryByRole('heading', { name: 'SQL joins' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Upvote Indexing' }));
    expect(await screen.findByRole('button', { name: 'Remove upvote for Indexing' })).toHaveAttribute('aria-pressed', 'true');
    expect(fetchMock).toHaveBeenCalledWith(api + '/notes/note-1/upvote', expect.objectContaining({
      body: '{"upvoted":true}', method: 'POST',
    }));
  });

  it('publishes a PDF using the signed upload and presents the stable download link', async () => {
    signIn();
    const path = 'notes/student/123-reference.pdf';
    const signedUrl = 'https://example.test/signed-upload';
    const publishedUrl = '/api/v1/academics/notes/e36c8b14-bfa3-47be-9de5-ab22118251ac/file';
    let notes: object[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/v1/utilities/storage/signed-upload') return json({ path, signedUrl });
      if (url === signedUrl) return json({});
      if (url === api + '/notes' && init?.method === 'POST') {
        notes = [{ ...JSON.parse(String(init.body)), id: 'note-1', course, uploader, fileUrl: publishedUrl, upvoteCount: 0 }];
        return json({ note: notes[0] }, 201);
      }
      return json({ notes, courses: [course], groups: [] });
    });

    renderAcademics();
    fireEvent.click(screen.getByRole('button', { name: 'Share notes' }));
    const formElement = screen.getByRole('form', { name: 'Share notes' });
    const form = within(formElement);
    fireEvent.change(form.getByLabelText('Note title'), { target: { value: 'Quick reference' } });
    fireEvent.change(form.getByLabelText('Faculty name'), { target: { value: 'Prof. Nair' } });
    fireEvent.change(form.getByLabelText('Course code'), { target: { value: course.code } });
    fireEvent.change(form.getByLabelText('PDF file (up to 8 MB)'), {
      target: { files: [new File(['%PDF-1.7'], 'reference.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.submit(formElement);

    expect(await screen.findByRole('link', { name: 'Download PDF' })).toHaveAttribute('href', publishedUrl);
    expect(fetchMock).toHaveBeenCalledWith(signedUrl, expect.objectContaining({ method: 'PUT' }));
    expect(fetchMock).toHaveBeenCalledWith(api + '/notes', expect.objectContaining({
      method: 'POST', body: expect.stringContaining(`"filePath":"${path}"`),
    }));
  });

  it('loads JSON into a draft before replacing the saved timetable', async () => {
    signIn();
    const entry: TimetableEntry = {
      courseCode: course.code, courseTitle: course.title, dayOfWeek: 6, startTime: '10:00', endTime: '10:50',
    };
    let slots: TimetableEntry[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === api + '/timetable' && init?.method === 'PUT') {
        slots = JSON.parse(String(init.body)).slots;
        return json({ slotsSaved: slots.length });
      }
      if (String(url).startsWith(api + '/timetable/free-slots')) return json({
        hasTimetable: Boolean(slots.length),
        occupiedSlots: slots.map((slot) => ({ ...slot, id: 'slot-1', course, startMinute: 600, endMinute: 650 })),
        freeSlots: [],
      });
      return json({ notes: [], courses: [course], groups: [] });
    });

    renderAcademics('/dashboard/academics?view=timetable');
    fireEvent.click(await screen.findByRole('button', { name: 'Add classes' }));
    const file = new File(['sample'], 'timetable.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify({ slots: [entry] }) });
    fireEvent.change(screen.getByLabelText('Import JSON into draft'), { target: { files: [file] } });
    expect(await screen.findByText('Loaded 1 class into the draft. Save your timetable to apply the import.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => url === api + '/timetable' && init?.method === 'PUT')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save timetable' }));
    expect(await screen.findByText('Saved 1 class to your timetable.')).toBeInTheDocument();
    expect(screen.getByText('10:00–10:50')).toBeInTheDocument();
  });
});
