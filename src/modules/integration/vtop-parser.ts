import * as cheerio from 'cheerio';

export interface ParsedVtopSlot {
  courseCode: string;
  courseTitle: string;
  credits: number;
  slotCode: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  roomCode?: string;
  facultyName?: string;
}

export interface ParsedVtopProfile {
  regNo?: string;
  fullName?: string;
  branch?: string;
  semester?: number;
  hostelBlock?: string;
  roomNumber?: string;
  slots: ParsedVtopSlot[];
}

// Standard VIT theory slot schedule fallback when HTML/JSON omits explicit day/time
const VIT_SLOT_PRESETS: Record<
  string,
  Array<{ dayOfWeek: number; startMinute: number; endMinute: number }>
> = {
  A1: [
    { dayOfWeek: 1, startMinute: 480, endMinute: 530 },
    { dayOfWeek: 3, startMinute: 540, endMinute: 590 },
  ],
  B1: [
    { dayOfWeek: 2, startMinute: 480, endMinute: 530 },
    { dayOfWeek: 4, startMinute: 540, endMinute: 590 },
  ],
  C1: [
    { dayOfWeek: 3, startMinute: 480, endMinute: 530 },
    { dayOfWeek: 5, startMinute: 540, endMinute: 590 },
  ],
  D1: [
    { dayOfWeek: 4, startMinute: 480, endMinute: 530 },
    { dayOfWeek: 1, startMinute: 600, endMinute: 650 },
  ],
  E1: [
    { dayOfWeek: 5, startMinute: 480, endMinute: 530 },
    { dayOfWeek: 2, startMinute: 600, endMinute: 650 },
  ],
  F1: [
    { dayOfWeek: 1, startMinute: 540, endMinute: 590 },
    { dayOfWeek: 3, startMinute: 600, endMinute: 650 },
  ],
  G1: [
    { dayOfWeek: 2, startMinute: 540, endMinute: 590 },
    { dayOfWeek: 4, startMinute: 600, endMinute: 650 },
  ],
};

/**
 * Parses "HH:MM" (24-hour) string into minutes since midnight.
 */
export function parseTimeToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) {
    throw new Error(`Invalid time format "${timeStr}". Expected HH:MM.`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Out-of-range time "${timeStr}".`);
  }
  return hours * 60 + minutes;
}

/**
 * Parses exported VTOP timetable HTML table rows into normalized course + slot objects.
 * Supports rows containing course code/title, slot code (e.g. A1+TA1), room, and faculty.
 */
export function parseVtopHtml(html: string): ParsedVtopProfile {
  const $ = cheerio.load(html);
  const slots: ParsedVtopSlot[] = [];

  const regNo = $('[data-vtop-regno]').first().text().trim() || undefined;
  const fullName = $('[data-vtop-name]').first().text().trim() || undefined;
  const branch = $('[data-vtop-branch]').first().text().trim() || undefined;
  const hostelBlock = $('[data-vtop-hostel]').first().text().trim() || undefined;
  const roomNumber =
    $('[data-vtop-room-number]').first().text().trim() ||
    $('[data-vtop-room]').first().text().trim() ||
    undefined;

  $('table tr').each((_, row) => {
    const cells = $(row)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();

    if (cells.length < 4) return;

    // Locate a VIT-style course code (e.g. BCSE302L, BMAT202P)
    const courseCellIndex = cells.findIndex((c) => /^[A-Z]{4}\d{3}[A-Z]?$/.test(c));
    if (courseCellIndex === -1) return;

    const courseCode = cells[courseCellIndex]!;
    const courseTitle = cells[courseCellIndex + 1] || courseCode;
    const rawSlot = cells.find((c) => /^[A-G][12](\+T[A-G][12])?$/i.test(c)) ?? 'A1';
    const primarySlot = rawSlot.split('+')[0]!.toUpperCase();
    const roomCode = cells.find((c) => /^(PRP|SJT|TT|SMV|CDMM|GDN)-\d+/i.test(c));
    const facultyName = cells[cells.length - 1] && cells[cells.length - 1] !== roomCode
      ? cells[cells.length - 1]
      : undefined;

    const presets = VIT_SLOT_PRESETS[primarySlot] ?? VIT_SLOT_PRESETS.A1!;
    for (const preset of presets) {
      slots.push({
        courseCode,
        courseTitle,
        credits: 3,
        slotCode: rawSlot,
        dayOfWeek: preset.dayOfWeek,
        startMinute: preset.startMinute,
        endMinute: preset.endMinute,
        roomCode,
        facultyName,
      });
    }
  });

  return {
    regNo,
    fullName,
    branch,
    hostelBlock,
    roomNumber,
    slots,
  };
}
