import { days } from './data.ts';

export const timetableDays = [...days, 'Sunday'];
const campusWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Asia/Kolkata' });

export function defaultTimetableDay(slots: readonly { dayOfWeek: number }[], lastDay = timetableDays.length) {
  const today = timetableDays.indexOf(campusWeekday.format(new Date())) + 1;
  if (slots.some(({ dayOfWeek }) => dayOfWeek === today)) return today;
  const scheduledDays = slots.map(({ dayOfWeek }) => dayOfWeek).filter((day) => day >= 1 && day <= lastDay);
  return scheduledDays.length ? Math.min(...scheduledDays) : today >= 1 && today <= lastDay ? today : 1;
}

export function TimetableDayPicker({ selected, onSelect, lastDay = days.length }: {
  selected: number;
  onSelect: (day: number) => void;
  lastDay?: number;
}) {
  const choices = timetableDays.slice(0, lastDay);
  return (
    <nav className="academic-day-picker" aria-label="Timetable days">
      {choices.map((day, index) => (
        <button key={day} type="button" className="academic-button academic-secondary" aria-label={day}
          aria-pressed={selected === index + 1} onClick={() => onSelect(index + 1)}>{day.slice(0, 3)}</button>
      ))}
    </nav>
  );
}
