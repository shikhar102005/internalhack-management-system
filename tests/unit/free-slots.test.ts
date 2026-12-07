import { describe, expect, it } from 'vitest';
import { detectFreeSlots, formatMinutes } from '../../src/modules/academics/free-slots.js';

describe('Timetable Free-Slot Detector', () => {
  it('merges overlapping classes and detects valid gaps', () => {
    const free = detectFreeSlots(
      [
        { dayOfWeek: 1, startMinute: 480, endMinute: 530 }, // 08:00 - 08:50
        { dayOfWeek: 1, startMinute: 510, endMinute: 570 }, // overlaps -> busy 08:00 - 09:30
        { dayOfWeek: 1, startMinute: 660, endMinute: 710 }, // 11:00 - 11:50 (gap: 09:30 - 11:00 = 90m)
      ],
      { days: [1], dayStartMinute: 480, dayEndMinute: 780, minDurationMinutes: 30 }
    );

    expect(free).toEqual([
      {
        dayOfWeek: 1,
        startMinute: 570,
        endMinute: 660,
        durationMinutes: 90,
        startLabel: '09:30',
        endLabel: '11:00',
      },
      {
        dayOfWeek: 1,
        startMinute: 710,
        endMinute: 780,
        durationMinutes: 70,
        startLabel: '11:50',
        endLabel: '13:00',
      },
    ]);
  });

  it('ignores short breaks below minDurationMinutes', () => {
    const free = detectFreeSlots(
      [
        { dayOfWeek: 2, startMinute: 480, endMinute: 530 },
        { dayOfWeek: 2, startMinute: 540, endMinute: 600 }, // 10 min passing break
      ],
      { days: [2], dayStartMinute: 480, dayEndMinute: 600, minDurationMinutes: 30 }
    );

    expect(free).toHaveLength(0);
  });

  it('formats minutes accurately', () => {
    expect(formatMinutes(530)).toBe('08:50');
    expect(formatMinutes(1140)).toBe('19:00');
  });
});
