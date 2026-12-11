import { expect, it } from 'vitest';
import type { AcademicCalendarSnapshot } from '../../../shared/academic-calendar.ts';
import { classActivity, registeredEventActivity, retainScheduleNotices, sortLandingActivity } from '../pages/landing-activity.ts';

const saturday = '2026-12-12';
const time = (date: string, clock: string) => Date.parse(date + 'T' + clock + ':00+05:30');
const now = time(saturday, '08:00');
const slot = { courseCode: 'CSE1001', courseTitle: 'Monday timetable class', dayOfWeek: 1, startTime: '09:00', endTime: '09:50' };
function calendar(details: string[]): AcademicCalendarSnapshot {
  return {
    source: 'VTOP', capturedAt: '2026-12-11T00:00:00Z', semester: 'Winter', semesterId: 'winter',
    classGroup: 'General', classGroupId: 'general',
    months: [{ month: '2026-12', days: [{ date: saturday, details }] }],
  };
}

it('uses the announced Saturday order, ignores holidays, and handles a working day without an order', () => {
  const monday = classActivity([slot], calendar(['Instructional Day', 'Monday']), now);
  expect(monday.find(({ kind }) => kind === 'class')).toMatchObject({
    startsAt: time(saturday, '09:00'), endsAt: time(saturday, '09:50'), detail: expect.stringContaining('Monday day order'),
  });
  const holiday = classActivity([slot], calendar(['Holiday', 'Monday timetable']), now);
  expect(holiday.map(({ kind }) => kind)).toEqual(['class']);
  expect(holiday[0]?.startsAt).toBe(time('2026-12-14', '09:00'));
  const unclear = classActivity([slot, { ...slot, dayOfWeek: 6 }], calendar(['Working Saturday']), now);
  expect(unclear.find(({ kind }) => kind === 'saturday')?.detail).toContain('no weekday day order');
  expect(unclear.find(({ kind }) => kind === 'class')?.startsAt).toBe(time('2026-12-14', '09:00'));
});

it('reads registered VTOP events in IST and retains their notices after the event', () => {
  const fields = { organizer: null, venue: null, registrationDate: null, eventDate: '12-Dec-2026 - 12-Dec-2026', eventTime: '10:00 AM - 11:00 AM' };
  const events = registeredEventActivity([], [
    { ...fields, id: 'a', title: 'Registered', registered: true },
    { ...fields, id: 'b', title: 'Unregistered' },
  ]);
  expect(events).toEqual([expect.objectContaining({
    title: 'Registered', startsAt: time(saturday, '10:00'), endsAt: time(saturday, '11:00'),
  })]);
  const later = time(saturday, '12:00');
  expect(sortLandingActivity(events, later)).toEqual(events);
  expect(retainScheduleNotices([], events, later, new Set())).toEqual([]);
  expect(retainScheduleNotices(events, [], later, new Set())).toEqual(events);
  expect(retainScheduleNotices(events, [], later, new Set(['vtop-event-a']))).toEqual([]);
});
