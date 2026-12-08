import type { UserProfile } from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { dispatchNotification } from '../notifications/notification.service.js';
import { parseTimeToMinutes, parseVtopHtml, type ParsedVtopSlot } from './vtop-parser.js';

export interface VtopJsonImportInput {
  mode: 'JSON' | 'HTML' | 'DEMO';
  html?: string;
  profile?: {
    regNo?: string;
    fullName?: string;
    branch?: string;
    semester?: number;
    hostelBlock?: string;
    roomNumber?: string;
    extraAutofill?: Record<string, unknown>;
  };
  slots?: Array<{
    courseCode: string;
    courseTitle: string;
    credits?: number;
    slotCode: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    roomCode?: string;
    facultyName?: string;
  }>;
}

const DEMO_VTOP_SLOTS: ParsedVtopSlot[] = [
  {
    courseCode: 'BCSE302L',
    courseTitle: 'Database Systems',
    credits: 3,
    slotCode: 'A1',
    dayOfWeek: 1,
    startMinute: 480,
    endMinute: 530,
    roomCode: 'PRP-214',
    facultyName: 'Dr. Kavitha Nair',
  },
  {
    courseCode: 'BCSE306L',
    courseTitle: 'Artificial Intelligence',
    credits: 3,
    slotCode: 'D1',
    dayOfWeek: 1,
    startMinute: 660,
    endMinute: 710,
    roomCode: 'SJT-G04',
    facultyName: 'Prof. Arvind Krishnan',
  },
];

/**
 * Syncs student timetable & profile metadata from exported VTOP HTML/JSON or demo snapshot.
 */
export async function importVtopData(user: UserProfile, input: VtopJsonImportInput) {
  const prisma = getPrisma();
  let slots: ParsedVtopSlot[] = [];
  let parsedMeta: Partial<VtopJsonImportInput['profile']> = {};

  if (input.mode === 'HTML') {
    if (!input.html?.trim()) {
      throw Errors.badRequest('HTML payload is required when mode is HTML');
    }
    const parsed = parseVtopHtml(input.html);
    slots = parsed.slots;
    parsedMeta = {
      regNo: parsed.regNo,
      fullName: parsed.fullName,
      branch: parsed.branch,
      hostelBlock: parsed.hostelBlock,
      roomNumber: parsed.roomNumber,
    };
  } else if (input.mode === 'JSON') {
    slots = (input.slots ?? []).map((s) => ({
      courseCode: s.courseCode.trim().toUpperCase(),
      courseTitle: s.courseTitle.trim(),
      credits: s.credits ?? 3,
      slotCode: s.slotCode.trim().toUpperCase(),
      dayOfWeek: s.dayOfWeek,
      startMinute: parseTimeToMinutes(s.startTime),
      endMinute: parseTimeToMinutes(s.endTime),
      roomCode: s.roomCode,
      facultyName: s.facultyName,
    }));
  } else {
    slots = DEMO_VTOP_SLOTS;
  }

  const uniqueCourseCodes = new Map<string, { title: string; credits: number }>();
  for (const s of slots) {
    if (!uniqueCourseCodes.has(s.courseCode)) {
      uniqueCourseCodes.set(s.courseCode, { title: s.courseTitle, credits: s.credits });
    }
  }

  const courseIdByCode = new Map<string, string>();
  for (const [code, meta] of uniqueCourseCodes.entries()) {
    const course = await prisma.course.upsert({
      where: { code },
      update: { title: meta.title, credits: meta.credits },
      create: { code, title: meta.title, credits: meta.credits },
    });
    courseIdByCode.set(code, course.id);
  }

  await prisma.$transaction(async (tx) => {
    await tx.timetableSlot.deleteMany({ where: { userId: user.id } });
    if (slots.length > 0) {
      await tx.timetableSlot.createMany({
        data: slots.map((s) => ({
          userId: user.id,
          courseId: courseIdByCode.get(s.courseCode)!,
          slotCode: s.slotCode,
          dayOfWeek: s.dayOfWeek,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
          roomCode: s.roomCode,
          facultyName: s.facultyName,
        })),
      });
    }

    const existingAutofill =
      typeof user.autofillData === 'object' && user.autofillData !== null
        ? (user.autofillData as Record<string, unknown>)
        : {};

    await tx.userProfile.update({
      where: { id: user.id },
      data: {
        regNo: input.profile?.regNo ?? parsedMeta?.regNo ?? user.regNo,
        fullName: input.profile?.fullName ?? parsedMeta?.fullName ?? user.fullName,
        branch: input.profile?.branch ?? parsedMeta?.branch ?? user.branch,
        semester: input.profile?.semester ?? user.semester,
        hostelBlock: input.profile?.hostelBlock ?? parsedMeta?.hostelBlock ?? user.hostelBlock,
        roomNumber: input.profile?.roomNumber ?? parsedMeta?.roomNumber ?? user.roomNumber,
        vtopSyncedAt: new Date(),
        autofillData: {
          ...existingAutofill,
          ...(input.profile?.extraAutofill ?? {}),
        } as object,
      },
    });

    await tx.vtopImportLog.create({
      data: {
        userId: user.id,
        sourceType: input.mode,
        importedCoursesCount: uniqueCourseCodes.size,
        importedSlotsCount: slots.length,
      },
    });
  });

  await dispatchNotification({
    userId: user.id,
    module: 'INTEGRATION',
    eventType: 'VTOP_SYNC_COMPLETE',
    title: 'VTOP Timetable & Profile Synced',
    body: `Imported ${uniqueCourseCodes.size} courses and ${slots.length} timetable slots.`,
    requirementHint: {
      matchesRequirement: true,
      requirementReason: 'Direct response to your VTOP sync action',
    },
    payload: { coursesCount: uniqueCourseCodes.size, slotsCount: slots.length },
  });

  return {
    coursesImported: uniqueCourseCodes.size,
    slotsImported: slots.length,
  };
}

/**
 * Pre-fills a form template strictly using the requesting student's own stored profile.
 */
export function buildPrivacyScopedAutofill(
  user: UserProfile,
  requiredFields: readonly string[],
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const storedExtra =
    typeof user.autofillData === 'object' && user.autofillData !== null
      ? (user.autofillData as Record<string, unknown>)
      : {};

  const pool: Record<string, unknown> = {
    regNo: user.regNo,
    vitEmail: user.vitEmail,
    fullName: user.fullName,
    phone: user.phone,
    branch: user.branch,
    semester: user.semester,
    hostelBlock: user.hostelBlock,
    roomNumber: user.roomNumber,
    ...storedExtra,
  };

  const filled: Record<string, unknown> = {};
  for (const field of requiredFields) {
    filled[field] = overrides[field] ?? pool[field] ?? null;
  }
  return { ...filled, ...overrides };
}
