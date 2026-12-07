export interface ScheduledSlot {
  dayOfWeek: number; // 1 (Mon) - 6 (Sat)
  startMinute: number;
  endMinute: number;
}

export interface FreeSlot {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  startLabel: string;
  endLabel: string;
}

const CAMPUS_DAY_START = 8 * 60; // 08:00
const CAMPUS_DAY_END = 19 * 60; // 19:00
const DEFAULT_MIN_FREE_MINUTES = 30;

/**
 * Formats minutes-since-midnight (e.g. 510 -> "08:30").
 */
export function formatMinutes(totalMinutes: number): string {
  const hrs = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, '0');
  const mins = (totalMinutes % 60).toString().padStart(2, '0');
  return `${hrs}:${mins}`;
}

/**
 * Computes free time windows on a single day or across Mon-Fri (days 1-5)
 * by merging overlapping occupied timetable blocks and finding gaps >= minDurationMinutes.
 */
export function detectFreeSlots(
  slots: readonly ScheduledSlot[],
  options: {
    days?: number[];
    dayStartMinute?: number;
    dayEndMinute?: number;
    minDurationMinutes?: number;
  } = {}
): FreeSlot[] {
  const days = options.days ?? [1, 2, 3, 4, 5];
  const dayStart = options.dayStartMinute ?? CAMPUS_DAY_START;
  const dayEnd = options.dayEndMinute ?? CAMPUS_DAY_END;
  const minDuration = options.minDurationMinutes ?? DEFAULT_MIN_FREE_MINUTES;

  const freeSlots: FreeSlot[] = [];

  for (const day of days) {
    const dayBlocks = slots
      .filter((s) => s.dayOfWeek === day && s.endMinute > dayStart && s.startMinute < dayEnd)
      .map((s) => ({
        start: Math.max(dayStart, s.startMinute),
        end: Math.min(dayEnd, s.endMinute),
      }))
      .sort((a, b) => a.start - b.start);

    // Merge overlapping or adjacent busy intervals
    const merged: Array<{ start: number; end: number }> = [];
    for (const block of dayBlocks) {
      const last = merged[merged.length - 1];
      if (!last || block.start > last.end) {
        merged.push({ ...block });
      } else {
        last.end = Math.max(last.end, block.end);
      }
    }

    let cursor = dayStart;
    for (const busy of merged) {
      if (busy.start - cursor >= minDuration) {
        freeSlots.push({
          dayOfWeek: day,
          startMinute: cursor,
          endMinute: busy.start,
          durationMinutes: busy.start - cursor,
          startLabel: formatMinutes(cursor),
          endLabel: formatMinutes(busy.start),
        });
      }
      cursor = Math.max(cursor, busy.end);
    }

    if (dayEnd - cursor >= minDuration) {
      freeSlots.push({
        dayOfWeek: day,
        startMinute: cursor,
        endMinute: dayEnd,
        durationMinutes: dayEnd - cursor,
        startLabel: formatMinutes(cursor),
        endLabel: formatMinutes(dayEnd),
      });
    }
  }

  return freeSlots;
}
