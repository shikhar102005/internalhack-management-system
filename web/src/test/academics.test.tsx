import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStoredSession, saveStoredSession, vtopFeedsEndpoint } from '../lib/api.ts';
import { AppRoutes } from '../App.tsx';
import { PageLogButton, PageLogProvider } from '../components/PageLog.tsx';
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
  return render(<MemoryRouter initialEntries={[route]}>
    <PageLogProvider page="/dashboard/academics"><PageLogButton /><AcademicsPage /></PageLogProvider>
  </MemoryRouter>);
}
function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => {
  saveStoredSession(null);
  sessionStorage.clear();
});

describe('Academics page', () => {
  it('opens the academic calendar and syncs only that feed when the account has no cached calendar', async () => {
    signIn();
    const endpoint = '/api/v1/integration/vtop/calendar';
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === endpoint) return json({ state: 'empty', canSync: true });
      if (url === endpoint + '/sync') return json({
        state: 'ready', calendar: { source: 'VTOP', capturedAt: '2026-12-11T00:00:00Z',
          semester: 'Winter Semester 2026-27', classGroup: 'General',
          months: [
            { month: '2098-12', days: [{ date: '2098-12-12', details: ['Instructional day'] }] },
            { month: '2099-01', days: [{ date: '2099-01-01', details: ['Holiday'] }] },
          ],
        },
      });
      return json({ courses: [], notes: [] });
    });
    renderAcademics('/dashboard/academics?view=calendar');
    expect(await screen.findByRole('heading', { name: 'December 2098' })).toBeInTheDocument();
    expect(screen.getByText('Instructional day')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2099' })).toBeInTheDocument();
    const vtopRequests = fetched.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/integration/vtop/'));
    expect(vtopRequests).toEqual([endpoint, endpoint + '/sync']);
  });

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

  it('shows the signed-in VIT user’s VTOP timetable, ignores guest cache, and clears it when the account changes', async () => {
    const key = 'd'.repeat(64);
    sessionStorage.setItem('vitsy-private-timetable:guest', key);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === vtopFeedsEndpoint) {
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'Bearer test-token') {
          return json({
            timetable: {
              state: 'ready',
              snapshot: {
                source: 'VTOP', semester: 'Winter Semester 2026-27',
                capturedAt: '2026-12-09T08:00:00Z', slots: [
                  { courseCode: course.code, courseTitle: course.title, dayOfWeek: 7, startTime: '10:00', endTime: '10:50', roomCode: 'PRP-100' },
                ],
              },
            },
          });
        }
        return json({ timetable: { state: 'not-connected', snapshot: null } });
      }
      if (String(url).startsWith(api + '/timetable/free-slots')) return json({ hasTimetable: false, occupiedSlots: [], freeSlots: [] });
      return json({ notes: [], groups: [], courses: [course] });
    });

    // Unauthenticated guest never reads cached /__vitsy/vtop-timetable
    const guest = renderAcademics(`/dashboard/academics?view=timetable#vtopTimetable=${key}`);
    expect(screen.queryByText('PRP-100')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/__vitsy/vtop-timetable')).toHaveLength(0);
    guest.unmount();

    // Signed-in VIT user gets their timetable from vtopFeedsEndpoint
    signIn();
    renderAcademics('/dashboard/academics?view=timetable');
    expect(await screen.findByText('PRP-100')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sunday' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Monday' }));
    expect(screen.getByText('No VTOP classes for this day.')).toBeInTheDocument();

    // Switching VIT account immediately clears the previous user's synced timetable
    act(() => saveStoredSession({
      accessToken: 'other-token', refreshToken: 'other-refresh',
      user: { id: 'student-2', fullName: 'Second Student', vitEmail: 'second@vitstudent.ac.in', role: 'STUDENT' },
    }));
    expect(await screen.findByRole('link', { name: 'Connect VTOP in Alerts & Account' })).toBeInTheDocument();
    expect(screen.queryByText('PRP-100')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/__vitsy/vtop-timetable')).toHaveLength(0);
  });

  it('shows every class on the selected day after a VTOP sync in Alerts', async () => {
    signIn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url !== vtopFeedsEndpoint) return json({ notes: [], groups: [], courses: [] });
      return json({ timetable: { state: 'ready', snapshot: {
        source: 'VTOP', semester: 'Winter Semester 2026-27', capturedAt: '2026-12-09T08:00:00Z', slots: [
          ...Array.from({ length: 5 }, (_, index) => ({ courseCode: course.code, courseTitle: course.title, dayOfWeek: 1,
            startTime: `${10 + index}:00`, endTime: `${10 + index}:50`, roomCode: `PRP-${210 + index}` })),
          { courseCode: course.code, courseTitle: course.title, dayOfWeek: 2, startTime: '09:00', endTime: '09:50', roomCode: 'PRP-305' },
        ],
      } } });
    });

    renderAcademics('/dashboard/academics?view=timetable');
    expect(screen.queryByRole('button', { name: 'Add classes' })).not.toBeInTheDocument();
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
    expect(screen.getByRole('link', { name: 'Sync in Alerts & Account' })).toHaveAttribute('href', '/dashboard/notifications');
    const read = fetchMock.mock.calls.find(([url]) => url === vtopFeedsEndpoint);
    expect(new Headers(read?.[1]?.headers).get('Authorization')).toBe('Bearer test-token');
    expect(fetchMock.mock.calls.some(([url]) => url === '/__vitsy/vtop-timetable')).toBe(false);
  });

  it('refreshes the signed-in VITSY session and retries the VTOP timetable read', async () => {
    signIn();
    const attempts: Array<string | null> = [];
    let refreshes = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/v1/auth/refresh') {
        refreshes += 1;
        return json({ accessToken: 'renewed-token', refreshToken: 'rotated-refresh' });
      }
      if (url !== vtopFeedsEndpoint) return json({ notes: [], groups: [], courses: [] });
      const authorization = new Headers(init?.headers).get('Authorization');
      attempts.push(authorization);
      if (authorization !== 'Bearer renewed-token') return json({ error: { message: 'Expired VITSY session' } }, 401);
      return json({ timetable: { state: 'ready', snapshot: {
        source: 'VTOP', semester: 'Current Semester', capturedAt: '2026-12-09T08:00:00Z', slots: [],
      } } });
    });

    renderAcademics('/dashboard/academics?view=timetable');
    expect(await screen.findByText('Current Semester')).toBeInTheDocument();
    expect(attempts.slice(0, 2)).toEqual(['Bearer test-token', 'Bearer renewed-token']);
    expect(refreshes).toBe(1);
    expect(getStoredSession()).toMatchObject({ accessToken: 'renewed-token', refreshToken: 'rotated-refresh', user: { id: 'student' } });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/refresh', expect.objectContaining({
      body: JSON.stringify({ refreshToken: 'test-refresh' }),
    }));
  });

  it('opens real VITSY sign-in when the saved timetable session cannot be refreshed', async () => {
    signIn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === vtopFeedsEndpoint || url === '/api/v1/auth/refresh') return json({}, 401);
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

  it('publishes PPTX, Word, and PDF files and lets the uploader delete their own note', async () => {
    signIn();
    const path = 'notes/student/123-deck.pptx';
    const signedUrl = 'https://example.test/signed-upload';
    const publishedUrl = '/api/v1/academics/notes/e36c8b14-bfa3-47be-9de5-ab22118251ac/file';
    let notes: object[] = [
      {
        id: 'peer-note',
        title: 'Peer Word Doc',
        facultyName: 'Prof. Roy',
        course,
        uploader,
        fileUrl: 'https://example.test/word.docx',
        upvoteCount: 0,
      },
    ];
    const ownUploader = { id: 'student', fullName: 'Test Student' };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/v1/utilities/storage/signed-upload') return json({ path, signedUrl });
      if (url === signedUrl) return json({});
      if (url === api + '/notes' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { courseCode: string; courseTitle?: string };
        notes = [
          {
            ...body,
            id: 'note-1',
            course: { id: 'c-soc', code: body.courseCode, title: body.courseTitle ?? body.courseCode },
            uploader: ownUploader,
            fileUrl: publishedUrl,
            upvoteCount: 0,
            createdAt: new Date().toISOString(),
          },
          ...notes,
        ];
        return json({ note: notes[0] }, 201);
      }
      if (url === api + '/notes/note-1' && init?.method === 'DELETE') {
        notes = notes.filter((n) => (n as { id: string }).id !== 'note-1');
        return json({ deleted: true, id: 'note-1' });
      }
      if (url === api + '/notes/note-1' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          title: string; facultyName: string; courseCode: string; courseTitle?: string;
        };
        notes = notes.map((n) => (n as { id: string }).id === 'note-1' ? {
          ...(n as object),
          title: body.title,
          facultyName: body.facultyName,
          course: { id: 'c-soc', code: body.courseCode, title: body.courseTitle ?? body.courseCode },
        } : n);
        return json({ note: notes[0] });
      }
      return json({ notes, courses: [course], groups: [] });
    });

    renderAcademics();
    expect(await screen.findByRole('heading', { name: 'Peer Word Doc' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Peer Word Doc' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Share notes' }));
    const formElement = screen.getByRole('form', { name: 'Share notes' });
    const form = within(formElement);
    fireEvent.change(form.getByLabelText('Note title'), { target: { value: 'Quick deck' } });
    fireEvent.change(form.getByLabelText('Faculty name'), { target: { value: 'Prof. Nair' } });
    fireEvent.change(form.getByLabelText('Course code'), { target: { value: 'BHUM106L' } });
    expect(form.getByLabelText(/course name/i)).toHaveValue('');
    fireEvent.change(form.getByLabelText(/notes file/i), {
      target: {
        files: [new File(['pptx-bytes'], 'deck.pptx', {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        })],
      },
    });
    fireEvent.submit(formElement);

    expect(await screen.findByRole('link', { name: 'Download notes' })).toHaveAttribute('href', publishedUrl);
    expect(screen.getByText('New', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('BHUM106L')).toBeInTheDocument();
    expect(screen.queryByText(/BHUM106L\s*·\s*BHUM106L/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(signedUrl, expect.objectContaining({ method: 'PUT' }));
    expect(fetchMock).toHaveBeenCalledWith(api + '/notes', expect.objectContaining({
      method: 'POST', body: expect.stringContaining(`"filePath":"${path}"`),
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Quick deck' }));
    const editForm = within(screen.getByRole('form', { name: 'Edit Quick deck' }));
    fireEvent.change(editForm.getByLabelText('Course name'), { target: { value: 'Principles of Sociology' } });
    fireEvent.click(editForm.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('BHUM106L · Principles of Sociology')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Quick deck' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(api + '/notes/note-1', expect.objectContaining({ method: 'DELETE' })));
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Shared note deleted.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    expect(await screen.findByRole('heading', { name: 'Peer Word Doc' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Quick deck' })).toBeNull();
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
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Loaded 1 class into the draft.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    expect(fetchMock.mock.calls.some(([url, init]) => url === api + '/timetable' && init?.method === 'PUT')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save timetable' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Saved 1 class to your timetable.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close log' }));
    expect(screen.getByText('10:00–10:50')).toBeInTheDocument();
  });

  it('allows typing any course code without a datalist dropdown and exposes VTOP courses in filter and forms', async () => {
    signIn();
    let createdNoteBody: Record<string, unknown> | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === vtopFeedsEndpoint) {
        return json({
          timetable: {
            state: 'ready',
            snapshot: {
              source: 'VTOP',
              semester: 'Winter Semester 2026-27',
              capturedAt: '2026-12-09T08:00:00Z',
              slots: [
                { courseCode: 'BCSE401L', courseTitle: 'Internet of Things', dayOfWeek: 1, startTime: '09:00', endTime: '09:50' },
              ],
            },
          },
        });
      }
      if (url === api + '/notes' && init?.method === 'POST') {
        createdNoteBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return json({
          note: {
            id: 'n1', ...createdNoteBody, fileUrl: 'https://example.com/iot-notes.pdf',
            course: { id: 'c-vtop', code: 'BCSE401L', title: 'Internet of Things' },
            uploader: { id: 'u1', fullName: 'Test Student' }, upvoteCount: 0,
          },
        }, 201);
      }
      return json({ notes: [], courses: [course] });
    });

    renderAcademics();
    expect(screen.queryByRole('button', { name: 'Study groups' })).toBeNull();
    const filterInput = await screen.findByPlaceholderText('Course code');
    expect(filterInput).not.toHaveAttribute('list');
    fireEvent.change(filterInput, { target: { value: 'BCSE999L' } });
    expect(filterInput).toHaveValue('BCSE999L');

    const vtopFilterChip = await screen.findByRole('button', { name: 'BCSE401L' });
    fireEvent.click(vtopFilterChip);
    expect(filterInput).toHaveValue('BCSE401L');

    fireEvent.click(screen.getByRole('button', { name: 'Share notes' }));
    const noteFormEl = screen.getByRole('form', { name: 'Share notes' });
    const noteForm = within(noteFormEl);
    expect(noteForm.getByLabelText('Course code')).not.toHaveAttribute('list');
    fireEvent.change(noteForm.getByLabelText('Note title'), { target: { value: 'IoT Lab Notes' } });
    fireEvent.change(noteForm.getByLabelText('Faculty name'), { target: { value: 'Prof. Rao' } });
    fireEvent.click(noteForm.getByRole('button', { name: 'BCSE401L' }));
    expect(noteForm.getByLabelText('Course code')).toHaveValue('BCSE401L');
    fireEvent.change(noteForm.getByLabelText('Source'), { target: { value: 'link' } });
    fireEvent.change(noteForm.getByLabelText('Notes link'), { target: { value: 'https://example.com/iot-notes.pdf' } });
    fireEvent.submit(noteFormEl);

    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText('Your notes are shared.')).toBeInTheDocument();
    expect(createdNoteBody).toMatchObject({ courseCode: 'BCSE401L', courseTitle: 'Internet of Things' });
  });
});
