import type { AcademicCalendarSnapshot } from '../../../shared/academic-calendar.ts';
import type { RequestPriority } from '../../../shared/notification-events.ts';
import { timetableClock, vtopDaySessions, type VtopDaySlot } from './academics/vtop-day.ts';
import type { VtopEvent } from './events/vtop-feed.ts';

export interface RecentUpdateItem {
  id: string;
  title: string;
  detail: string;
  to: string;
  kind: 'lost-found' | 'laundry' | 'hostel' | 'notification' | 'class' | 'event' | 'saturday';
  requestPriority?: RequestPriority;
  createdAt?: string;
  startsAt?: number;
  endsAt?: number;
  notificationId?: string;
}

export interface CampusRegistration {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  venue?: string;
  isRegistered: boolean;
}

const zone = 'Asia/Kolkata';
const campusDate = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' });
const timeLabel = new Intl.DateTimeFormat('en-IN', { timeZone: zone, hour: 'numeric', minute: '2-digit' });
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekday = /\b(mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?)\b/gi;
const dayMs = 86_400_000;

function at(date: string, time: string) {
  return isoDay.test(date) && clock.test(time) ? Date.parse(date + 'T' + time + ':00+05:30') : NaN;
}

export function sortLandingActivity(items: RecentUpdateItem[], now: number) {
  const timestamp = (item: RecentUpdateItem) => {
    const time = Date.parse(item.createdAt ?? item.requestPriority?.createdAt ?? '');
    return Number.isFinite(time) ? time : 0;
  };
  const scheduled = (item: RecentUpdateItem) => item.kind === 'class' ||
    ((item.kind === 'event' || item.kind === 'saturday') && (item.endsAt ?? item.startsAt ?? 0) > now);
  return [...items].sort((a, b) => {
    const aScheduled = scheduled(a);
    const bScheduled = scheduled(b);
    if (aScheduled !== bScheduled) return aScheduled ? -1 : 1;
    if (aScheduled) {
      return (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity) || a.id.localeCompare(b.id);
    }
    return timestamp(b) - timestamp(a) || a.id.localeCompare(b.id);
  });
}

export function retainScheduleNotices(previous: RecentUpdateItem[], current: RecentUpdateItem[], now: number, read: Set<string>) {
  const byId = new Map(previous.filter((item) => !read.has(item.id)).map((item) => [item.id, item]));
  const result = current.filter((item) => {
    if (read.has(item.id)) return false;
    const end = item.endsAt ?? item.startsAt;
    return end === undefined || end > now || byId.has(item.id);
  });
  const currentIds = new Set(result.map((item) => item.id));
  for (const item of byId.values()) {
    if (!currentIds.has(item.id) && (item.endsAt ?? item.startsAt ?? Infinity) <= now) result.push(item);
  }
  return result;
}

const closedDay = /\b(?:holiday|vacation|non[- ]working|non[- ]instructional|no instructional|no classes)\b/i;

function saturdayOrder(details: string[]) {
  const hasWorkingNote = details.some((detail) => /\b(?:instructional|working\s+day|working\s+saturday|day\s+order|time\s*table|classes\s+(?:will|as|of))\b/i.test(detail));
  if (!hasWorkingNote) return null;
  const scheduleDetails = details.filter((detail) =>
    /\b(?:instructional|working|order|time\s*table|classes)\b/i.test(detail) ||
    /^(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?)\.?$/i.test(detail.trim()),
  );
  const orders = new Set(scheduleDetails.flatMap((detail) => [...detail.replace(/\bworking\s+saturday\b/i, 'working').matchAll(weekday)])
    .map((match) => weekdays.findIndex((name) => name.toLowerCase().startsWith(match[0].toLowerCase())) + 1));
  // "Working Saturday - Friday timetable" names the date and the schedule.
  if (orders.size > 1) orders.delete(6);
  const day = orders.size === 1 ? orders.values().next().value ?? 0 : 0;
  const number = scheduleDetails.join(' ').match(/\bday\s+order\s*[:–-]?\s*([1-6])\b/i)?.[1];
  return { day, label: day ? weekdays[day - 1] + ' day order' : number ? 'Day order ' + number : null };
}

export function classActivity(slots: readonly VtopDaySlot[], calendar: AcademicCalendarSnapshot | undefined, now: number) {
  const dayDetails = new Map(calendar?.months.flatMap(({ days }) => days.map(({ date, details }) => [date, details] as const)));
  const today = campusDate.format(now);
  const days = new Date(today + 'T00:00:00Z').getTime();
  const results: RecentUpdateItem[] = [];
  const usableSlots = slots.filter(({ startTime, endTime }) => clock.test(startTime) && clock.test(endTime));
  let foundClassDay = false;
  for (let offset = 0; offset <= 14; offset++) {
    const dateUtc = new Date(days + offset * dayMs);
    const date = dateUtc.toISOString().slice(0, 10);
    const day = dateUtc.getUTCDay();
    if (day === 0) continue;
    const details = dayDetails.get(date) ?? [];
    if (details.some((detail) => closedDay.test(detail))) continue;
    const saturday = day === 6 ? saturdayOrder(details) : null;
    if (saturday) {
      results.push({
        id: 'saturday-' + date, kind: 'saturday', title: 'Working Saturday',
        detail: [dateLabel.format(at(date, '00:00')), saturday.label ?? 'VTOP has no weekday day order for this date'].join(' · '),
        startsAt: at(date, '00:00'), endsAt: at(date, '00:00') + dayMs, createdAt: date + 'T00:00:00+05:30',
        to: '/dashboard/academics?view=calendar',
      });
    }
    if (foundClassDay || (day === 6 && !saturday?.day)) continue;
    const scheduleDay = saturday?.day ?? day;
    for (const slot of vtopDaySessions(usableSlots, scheduleDay)) {
      const startsAt = at(date, slot.startTime);
      const endsAt = at(date, slot.endTime);
      if (!(endsAt > now && endsAt > startsAt)) continue;
      foundClassDay = true;
      results.push({
        id: ['class', date, slot.courseCode, slot.startTime, slot.endTime, slot.roomCode, slot.slotCode].join('-'),
        kind: 'class', title: slot.courseTitle,
        detail: [dateLabel.format(startsAt), timetableClock(slot.startTime) + '–' + timetableClock(slot.endTime), slot.roomCode, saturday?.label]
          .filter(Boolean).join(' · '),
        startsAt, endsAt, to: '/dashboard/academics?view=timetable',
      });
    }
  }
  return results;
}

function vtopDates(value?: string | null) {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  return [...(value ?? '').matchAll(/\b(?:\d{4}-\d{2}-\d{2}|(\d{1,2})[- /]([A-Za-z]{3,9}|\d{2})[- /](\d{4}))\b/g)].map(([text, day, month, year]) => {
    if (!day) return text;
    const number = /^\d+$/.test(month) ? Number(month) : months.indexOf(month.toLowerCase().slice(0, 3)) + 1;
    return `${year}-${String(number).padStart(2, '0')}-${day.padStart(2, '0')}`;
  });
}

function vtopTimes(value?: string | null) {
  return [...(value ?? '').matchAll(/\b(\d{1,2}):([0-5]\d)\s*(AM|PM)?\b/gi)].map(([, hour, minute, period]) => {
    const h = Number(hour);
    return String(period ? h % 12 + (period.toUpperCase() === 'PM' ? 12 : 0) : h).padStart(2, '0') + ':' + minute;
  });
}

export function registeredEventActivity(campus: CampusRegistration[], vtop: VtopEvent[]) {
  const notices: RecentUpdateItem[] = [];
  for (const event of campus) {
    const startsAt = Date.parse(event.startsAt);
    if (!event.isRegistered || !Number.isFinite(startsAt)) continue;
    const endsAt = Date.parse(event.endsAt);
    notices.push({
      id: 'event-' + event.id, kind: 'event', title: event.title,
      detail: [dateLabel.format(startsAt), timeLabel.format(startsAt), event.venue].filter(Boolean).join(' · '),
      startsAt, ...(Number.isFinite(endsAt) ? { endsAt } : {}), createdAt: event.startsAt, to: '/dashboard/events?view=clubs',
    });
  }
  for (const event of vtop) {
    if (!event.registered) continue;
    const dates = vtopDates(event.eventDate);
    const times = vtopTimes(event.eventTime);
    const startsAt = at(dates[0] ?? '', times[0] ?? '00:00');
    const endsAt = at(dates.at(-1) ?? '', times[1] ?? '23:59');
    notices.push({
      id: 'vtop-event-' + event.id, kind: 'event', title: event.title,
      detail: [event.eventDate, event.eventTime, event.venue].filter(Boolean).join(' · ') || 'Registered in VTOP',
      ...(Number.isFinite(startsAt) ? { startsAt, createdAt: new Date(startsAt).toISOString() } : {}),
      ...(Number.isFinite(endsAt) ? { endsAt } : {}),
      to: '/dashboard/events',
    });
  }
  return notices;
}

