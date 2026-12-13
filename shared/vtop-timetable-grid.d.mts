export interface VtopTimetableSlot {
  courseCode: string;
  courseTitle: string;
  slotCode: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  roomCode: string;
  classType: string;
}
export interface VtopTimetableSnapshot {
  source: 'VTOP';
  version: number;
  semester: string;
  semesterId?: string;
  capturedAt: string;
  slots: VtopTimetableSlot[];
}
export function readVtopTimetablePage(root?: Document | DocumentFragment, options?: { copiedTable?: boolean }): VtopTimetableSnapshot;
