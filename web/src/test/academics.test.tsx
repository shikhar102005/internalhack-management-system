import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStoredSession, saveStoredSession } from '../lib/api.ts';
import { AppRoutes } from '../App.tsx';
import { AcademicsPage } from '../pages/AcademicsPage.tsx';
import type { TimetableEntry } from '../pages/academics/data.ts';
import { timetableClock, vtopDaySessions, type VtopDaySlot } from '../pages/academics/vtop-day.ts';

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

afterEach(() => {
  saveStoredSession(null);
  sessionStorage.clear();
});

describe('Academics page', () => {
  it('combines adjacent lab periods and keeps later or different-room labs separate', () => {
    const lab: VtopDaySlot = { courseCode: course.code, courseTitle: course.title, classType: 'ELA', dayOfWeek: 3,
      roomCode: 'PRP-100', slotCode: 'L13', startTime: '08:00', endTime: '08:50' };
    const blocks = vtopDaySessions([
      { ...lab, slotCode: 'L14', startTime: '08:51', endTime: '09:40' },
      { ...lab, slotCode: 'L15', startTime: '09:51', endTime: '10:40' },
      { ...lab, slotCode: 'L16', roomCode: 'SJT-200', startTime: '10:41', endTime: '11:30' },
      { ...lab, dayOfWeek: 4 }, lab,
    ], 3);
    expect(blocks.map(({ slotCode }) => slotCode)).toEqual(['L13+L14', 'L15', 'L16']);
    expect(blocks[0]).toMatchObject({ startTime: '08:00', endTime: '09:40', roomCode: 'PRP-100' });
    expect(timetableClock('00:10')).toBe('12:10 AM');
    expect(timetableClock('14:50')).toBe('02:50 PM');
  });

  it('shows a private VTOP timetable and clears that view when the VITSY account changes', async () => {
    const key = 'd'.repeat(64);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/__vitsy/vtop-timetable' && new Headers(init?.headers).get('Authorization') === `Bearer ${key}`) {
        return json({ state: 'ready', snapshot: { source: 'VTOP', semester: 'Winter Semester 2026-27',
          capturedAt: '2026-12-09T08:00:00Z', slots: [
            { courseCode: course.code, courseTitle: course.title, dayOfWeek: 7, startTime: '10:00', endTime: '10:50', roomCode: 'PRP-100' },
          ] } });
      }
      if (url === '/__vitsy/vtop-timetable') return json({ state: 'not-connected', snapshot: null });
      if (String(url).startsWith(api + '/timetable/free-slots')) return json({ hasTimetable: false, occupiedSlots: [], freeSlots: [] });
      return json({ notes: [], groups: [], courses: [course] });
    });
    renderAcademics(`/dashboard/academics?view=timetable#vtopTimetable=${key}`);

    expect(await screen.findByText('PRP-100')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sunday' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Monday' }));
    expect(screen.getByText('No VTOP classes for this day.')).toBeInTheDocument();
    const privateReads = fetchMock.mock.calls.filter(([url]) => url === '/__vitsy/vtop-timetable').length;

    act(() => signIn());
    expect(await screen.findByRole('button', { name: 'Connect VTOP' })).toBeInTheDocument();
    expect(screen.queryByText('PRP-100')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/__vitsy/vtop-timetable' &&
      new Headers(init?.headers).get('Authorization') === `Bearer ${key}`)).toHaveLength(privateReads);
  });

  it('connects VTOP and displays classes from the normal timetable tab without importing a file', async () => {
    signIn();
    let connected = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url !== '/__vitsy/vtop-timetable') return json({ notes: [], groups: [], courses: [] });
      if (init?.method === 'POST') {
        connected = true;
        return json({ state: 'connecting' }, 202);
      }
      return json(connected ? { state: 'ready', snapshot: {
        source: 'VTOP', semester: 'Winter Semester 2026-27', capturedAt: '2026-12-09T08:00:00Z', slots: [
          ...Array.from({ length: 5 }, (_, index) => ({ courseCode: course.code, courseTitle: course.title, dayOfWeek: 1,
            startTime: `${10 + index}:00`, endTime: `${10 + index}:50`, roomCode: `PRP-${210 + index}` })),
          { courseCode: course.code, courseTitle: course.title, dayOfWeek: 2, startTime: '09:00', endTime: '09:50', roomCode: 'PRP-305' },
        ],
      } } : { state: 'not-connected', snapshot: null });
    });

    renderAcademics('/dashboard/academics?view=timetable');
    expect(screen.queryByRole('button', { name: 'Add classes' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect VTOP' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Monday' }));
    expect(await screen.findByText('PRP-210')).toBeInTheDocument();
    const monday = screen.getByRole('region', { name: 'Monday' });
    expect(within(monday).getAllByRole('article')).toHaveLength(5);
    expect(within(monday).getByText('PRP-214')).toBeInTheDocument();
    expect(screen.queryByText('PRP-305')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /next.*timetable/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tuesday' }));
    expect(screen.getByText('PRP-305')).toBeInTheDocument();
    expect(screen.queryByText('PRP-210')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
    const start = fetchMock.mock.calls.find(([url, init]) => url === '/__vitsy/vtop-timetable' && init?.method === 'POST');
    expect(new Headers(start?.[1]?.headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('refreshes the signed-in VITSY session and retries the VTOP connection once', async () => {
    signIn();
    const endpoint = '/__vitsy/vtop-timetable';
    const attempts: Array<string | null> = [];
    let refreshes = 0;
    let connected = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/v1/auth/refresh') {
        refreshes += 1;
        return json({ accessToken: 'renewed-token', refreshToken: 'rotated-refresh' });
      }
      if (url !== endpoint) return json({ notes: [], groups: [], courses: [] });
      if (init?.method === 'POST') {
        const authorization = new Headers(init.headers).get('Authorization');
        attempts.push(authorization);
        if (authorization !== 'Bearer renewed-token') return json({ error: { message: 'Expired VITSY session' } }, 401);
        connected = true;
        return json({ state: 'connecting' }, 202);
      }
      return json(connected ? { state: 'ready', snapshot: {
        source: 'VTOP', semester: 'Current Semester', capturedAt: '2026-12-09T08:00:00Z', slots: [],
      } } : { state: 'not-connected', snapshot: null });
    });

    renderAcademics('/dashboard/academics?view=timetable');
    fireEvent.click(await screen.findByRole('button', { name: 'Connect VTOP' }));
    expect(await screen.findByText('Current Semester')).toBeInTheDocument();
    expect(attempts).toEqual(['Bearer test-token', 'Bearer renewed-token']);
    expect(refreshes).toBe(1);
    expect(getStoredSession()).toMatchObject({ accessToken: 'renewed-token', refreshToken: 'rotated-refresh', user: { id: 'student' } });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/refresh', expect.objectContaining({
      body: JSON.stringify({ refreshToken: 'test-refresh' }),
    }));
  });

  it('opens real VITSY sign-in when the saved timetable session cannot be refreshed', async () => {
    signIn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/__vitsy/vtop-timetable' || url === '/api/v1/auth/refresh') return json({}, 401);
      return json({ notes: [], groups: [], courses: [] });
    });
    render(<MemoryRouter initialEntries={['/dashboard/academics?view=timetable']}><AppRoutes /></MemoryRouter>);

    const link = await screen.findByRole('link', { name: 'Sign in to VITSY again' });
    expect(screen.queryByText(/the last VTOP connection didn’t finish/i)).not.toBeInTheDocument();
    fireEvent.click(link);
    expect(await screen.findByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
  });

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
    fireEvent.click(screen.getByRole('button', { name: 'Edit a timetable in VITSY' }));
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
