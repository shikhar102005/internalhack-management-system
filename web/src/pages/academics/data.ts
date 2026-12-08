import { useEffect, useState } from 'react';
import { apiRequest, type SharedNoteRecord, type StudyGroupRecord } from '../../lib/api.ts';

export const academicsApi = '/api/v1/academics';
export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export interface Course { id: string; code: string; title: string }
export type Note = SharedNoteRecord & { upvoted?: boolean };
export type Group = StudyGroupRecord & { hasJoined?: boolean; creator?: { id: string; fullName: string } };

export interface TimetableEntry {
  courseCode: string;
  courseTitle: string;
  slotCode?: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  roomCode?: string;
  facultyName?: string;
}

export interface Timetable {
  hasTimetable: boolean;
  occupiedSlots: {
    id: string;
    course: Course;
    slotCode: string;
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
    roomCode: string | null;
    facultyName: string | null;
  }[];
  freeSlots: {
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
    startLabel: string;
    endLabel: string;
    durationMinutes: number;
    suggestedStudyGroups: { id: string; name: string; course: Course }[];
    suggestedFacilities: { id: string; name: string; locationText: string }[];
  }[];
}

interface RequestState<T> {
  key: string;
  data?: T;
  failed?: boolean;
}

export function useAcademicRequest<T>(path: string | null, token: string | undefined, revision: number) {
  const key = JSON.stringify([path, token, revision]);
  const [result, setResult] = useState<RequestState<T>>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void apiRequest<T>(path, { token, signal }).then((data) => {
      if (!signal.aborted) setResult({ key, data });
    }).catch(() => {
      if (!signal.aborted) setResult({ key, failed: true });
    });
    return () => controller.abort();
  }, [key, path, token]);
  const current = result?.key === key ? result : undefined;
  return { ...current, loading: path !== null && !current };
}

export function clockTime(total: number) {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function timeInMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function textField(data: FormData, key: string) {
  return String(data.get(key) ?? '').trim();
}

export function messageFrom(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !error.message.includes('\n') && !error.message.includes('prisma.')
    ? error.message : fallback;
}

export function safeNoteLink(value: string) {
  if (/^\/api\/v1\/academics\/notes\/[\da-f-]+\/file$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
