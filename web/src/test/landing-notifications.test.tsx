import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { saveStoredSession } from '../lib/api.ts';
import { LateHourSection } from '../pages/LateHourSection.tsx';

function signIn(id: string) {
  saveStoredSession({
    accessToken: id, refreshToken: id,
    user: { id, role: 'STUDENT', fullName: 'Test Student', vitEmail: 'test@vitstudent.ac.in' },
  });
}

afterEach(() => {
  saveStoredSession(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

it('orders unscheduled updates by recency, refreshes on live alerts, and clears data on account switch', async () => {
  const oldest = { id: 'older-ticket', createdAt: '2026-12-01T09:00:00Z' };
  const match = {
    id: 'match-alert', eventType: 'LOST_FOUND_MATCH', title: 'Possible match for your charger',
    body: 'A Found report may match.', payload: { lostItemId: 'report', matchId: 'match' },
    createdAt: '2026-12-02T09:00:00.000Z',
    requestPriority: { id: 'report', createdAt: '2026-12-02T09:00:00.000Z' },
  };
  const normal = { id: 'notice', eventType: 'ANNOUNCEMENT', title: 'Campus notice', body: 'Library update' };
  let firstAlerts: Array<typeof normal & Partial<typeof match>> = [
    match, normal, { id: 'log', eventType: 'VTOP_SYNCED', title: 'Portal sync log', body: 'Synced' },
  ];
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    const first = new Headers(init?.headers).get('Authorization') === 'Bearer student-a';
    if (path.endsWith('/notifications/stream')) {
      if (!first) return new Response(null, { status: 503 });
      return new Response(new ReadableStream<Uint8Array>({ start: (controller) => { stream = controller; } }), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    if (path.includes('/notifications')) return Response.json({
      notifications: first ? firstAlerts : [{ ...normal, id: 'other', title: 'Other account notice' }],
    });
    if (path.includes('/hostel/')) return Response.json({
      requests: first ? [{ ...oldest, type: 'CLEANING', deliveryStatus: 'SENT' }] : [],
    });
    if (path.includes('/lost-found')) return Response.json({
      items: first ? [{ id: 'report', kind: 'LOST', status: 'MATCHED', title: 'charger' }] : [],
    });
    return Response.json({ connected: false });
  });

  signIn('student-a');
  render(<MemoryRouter><LateHourSection /></MemoryRouter>);
  const panel = screen.getByRole('region', { name: 'Recent updates' });
  await within(panel).findByText(match.title);
  const titles = () => within(panel).getAllByRole('link').map((link) => link.querySelector('strong')?.textContent);
  expect(titles()).toEqual([match.title, 'Hostel cleaning (sent)', normal.title]);
  expect(within(panel).getAllByText('My request')).toHaveLength(2);
  expect(within(panel).queryByText('Portal sync log')).toBeNull();
  expect(within(panel).getByRole('link', { name: /Possible match for your charger/ })).toHaveAttribute('href', '/dashboard/utilities?match=match');

  firstAlerts = [
    { ...match, id: 'new', title: 'Update on an earlier request', createdAt: '2026-12-03T09:00:00.000Z',
      requestPriority: { id: 'prior', createdAt: '2026-11-30T09:00:00.000Z' } },
    ...firstAlerts,
  ];
  const encoder = new TextEncoder();
  expect(stream).toBeDefined();
  stream?.enqueue(encoder.encode('event: notifi'));
  stream?.enqueue(encoder.encode('cation\ndata: {}\n\n'));
  stream?.close();
  await within(panel).findByText('Update on an earlier request');
  expect(titles()[0]).toBe('Update on an earlier request');
  act(() => signIn('student-b'));
  expect(within(panel).queryByText(match.title)).toBeNull();
  await within(panel).findByText('Other account notice');
  expect(titles()).toEqual(['Other account notice']);
});

it('shows classes and registered events before reports, clears clicked notifications, and expires only the ended class', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-12T09:49:00+05:30'));
  const savedEvent = { id: 'event-a', title: 'Registered workshop', isRegistered: true,
    startsAt: '2026-12-12T10:30:00+05:30', endsAt: '2026-12-12T11:30:00+05:30' };
  const notification = { id: 'notice', eventType: 'ANNOUNCEMENT', title: 'Campus bulletin', body: 'Library update' };
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith('/notifications/stream')) return new Response(null, { status: 503 });
    if (path.includes('/notifications?')) return Response.json({ notifications: [
      notification,
      { ...notification, id: 'sync', title: 'VTOP sync completed', eventType: 'VTOP_SYNC_COMPLETE' },
      { ...notification, id: 'ns', title: 'NS request submitted', eventType: 'NS_AUTOFILL_SUCCESS' },
    ] });
    if (path.includes('/vtop/feeds')) return Response.json({ timetable: { snapshot: { slots: [
      { courseCode: 'CSE1001', courseTitle: 'Saturday class', dayOfWeek: 1, startTime: '09:00', endTime: '09:50', roomCode: 'SJT-103' },
      { courseCode: 'CSE1002', courseTitle: 'Next class', dayOfWeek: 1, startTime: '12:00', endTime: '12:50' },
    ] } } });
    if (path.includes('/vtop/calendar')) return Response.json({ state: 'ready', calendar: { months: [
      { month: '2026-12', days: [{ date: '2026-12-12', details: ['Working Saturday · Monday timetable'] }] },
    ] } });
    if (path.includes('/events?')) return Response.json({ events: [savedEvent, { ...savedEvent, id: 'event-b', title: 'Unregistered workshop', isRegistered: false }] });
    if (path.includes('/lost-found')) return Response.json({ items: [
      { id: 'new-report', kind: 'FOUND', status: 'OPEN', title: 'Water bottle', reporter: { id: 'another-student' }, createdAt: '2026-12-12T09:10:00+05:30' },
    ] });
    return Response.json({});
  });
  signIn('student-a');
  const page = render(<MemoryRouter><LateHourSection /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const panel = screen.getByRole('region', { name: 'Recent updates' });
  expect(within(panel).getAllByRole('link').map((link) => link.querySelector('strong')?.textContent)).toEqual([
    'Working Saturday', 'Saturday class', 'Registered workshop', 'Next class', 'Found · Water bottle', 'Campus bulletin',
  ]);
  expect(within(panel).getAllByText(/Monday day order/)).toHaveLength(3);
  expect(within(panel).queryByText('Unregistered workshop')).toBeNull();
  expect(within(panel).queryByText('VTOP sync completed')).toBeNull();
  expect(within(panel).queryByText('NS request submitted')).toBeNull();
  fireEvent.click(within(panel).getByRole('link', { name: /Campus bulletin/ }));
  expect(within(panel).queryByText('Campus bulletin')).toBeNull();
  expect(fetcher).toHaveBeenCalledWith('/api/v1/notifications/notice', expect.objectContaining({
    method: 'PATCH', body: '{"isRead":true}',
  }));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(within(panel).queryByText('Saturday class')).toBeNull();
  expect(within(panel).getByText('Registered workshop')).toBeInTheDocument();
  expect(within(panel).getByText('Found · Water bottle')).toBeInTheDocument();

  fireEvent.click(within(panel).getByRole('button', { name: 'Clear notification for Registered workshop' }));
  page.unmount();
  render(<MemoryRouter><LateHourSection /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByText('Registered workshop')).toBeNull();
  expect(screen.getByText('Next class')).toBeInTheDocument();
});
