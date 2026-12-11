export interface AcademicCalendarDay {
  date: string;
  details: string[];
}

export interface AcademicCalendarMonth {
  month: string;
  days: AcademicCalendarDay[];
}

export interface AcademicCalendarSnapshot {
  source: 'VTOP';
  capturedAt: string;
  semester: string;
  semesterId: string;
  classGroup: string;
  classGroupId: string;
  months: AcademicCalendarMonth[];
}

export type AcademicCalendarResult =
  | { state: 'ready'; calendar: AcademicCalendarSnapshot }
  | { state: 'empty'; canSync: boolean }
  | { state: 'select-group'; semester: string; groups: { id: string; name: string }[] };
