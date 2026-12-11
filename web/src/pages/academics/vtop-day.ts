import { timeInMinutes, type TimetableEntry } from './data.ts';

export interface VtopDaySlot extends TimetableEntry {
  classType?: string;
}

const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validVtopSlot(value: unknown): value is VtopDaySlot {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<VtopDaySlot>;
  return typeof slot.courseCode === 'string' && typeof slot.courseTitle === 'string' &&
    typeof slot.dayOfWeek === 'number' && Number.isInteger(slot.dayOfWeek) && slot.dayOfWeek >= 1 && slot.dayOfWeek <= 7 &&
    typeof slot.startTime === 'string' && time.test(slot.startTime) &&
    typeof slot.endTime === 'string' && time.test(slot.endTime) && slot.endTime > slot.startTime &&
    [slot.slotCode, slot.roomCode, slot.classType].every((value) => value === undefined || typeof value === 'string');
}
export function timetableClock(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return `${String(hours % 12 || 12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

function labNumber(slotCode?: string) {
  const match = /(?:^|\+)L(\d+)$/i.exec(slotCode ?? '');
  return match ? Number(match[1]) : null;
}

export function vtopDaySessions(slots: readonly VtopDaySlot[], day: number) {
  const classes = slots.filter((slot) => slot.dayOfWeek === day)
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime));
  const sessions: VtopDaySlot[] = [];
  for (const slot of classes) {
    const previous = sessions.at(-1);
    const lastLab = labNumber(previous?.slotCode);
    if (previous && lastLab !== null && labNumber(slot.slotCode) === lastLab + 1 &&
      previous.courseCode === slot.courseCode && previous.roomCode && previous.roomCode === slot.roomCode &&
      previous.classType === slot.classType) {
      const delay = timeInMinutes(slot.startTime) - timeInMinutes(previous.endTime);
      if (delay >= 0 && delay <= 1) {
        sessions[sessions.length - 1] = { ...previous, endTime: slot.endTime, slotCode: `${previous.slotCode}+${slot.slotCode}` };
        continue;
      }
    }
    sessions.push(slot);
  }
  return sessions;
}
