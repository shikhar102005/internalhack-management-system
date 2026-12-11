import { useEffect, useState } from 'react';
import { ApiRequestError, apiRequest, type CollaboratorRecord, type LostFoundRecord } from '../../lib/api.ts';

export const utilityApi = '/api/v1/utilities';
export type RunUtilityAction = (action: () => Promise<string>, finish?: () => void, onError?: (message: string) => void) => void;

export function writeUtility<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object) {
  return apiRequest<T>(utilityApi + path, { method, body: JSON.stringify(body) });
}
export const categories = [
  ['ELECTRONICS', 'Electronics'], ['BOOKS', 'Books & stationery'], ['ACCESSORIES', 'Accessories'],
  ['CLOTHING', 'Clothing'], ['DOCUMENTS', 'Documents & IDs'], ['SPORTS', 'Sports & equipment'],
  ['OTHER', 'Other'],
] as const;
export const directoryCategories = [
  ['CAFE', 'Cafés'], ['SPORTS_COURT', 'Sports courts'], ['LIBRARY', 'Libraries'],
  ['GYM', 'Gyms'], ['ATM', 'ATMs'], ['MEDICAL', 'Medical'],
  ['ACADEMIC', 'Academic buildings'], ['AUDITORIUM', 'Auditoriums'],
  ['STUDENT_SERVICES', 'Student services'], ['HOSTEL', 'Hostels'],
] as const;

export type Report = LostFoundRecord & { occurredAt?: string; imageUrl?: string | null; pendingMatches?: number; hasContactPhone?: boolean };
export type Project = CollaboratorRecord & { isOpen: boolean; hasApplied?: boolean };
export type Match = {
  id: string; score: number; status: 'PENDING' | 'CONFIRMED' | 'DISMISSED';
  lostItem: Report; foundItem: Report;
  messages?: MatchMessage[];
};
export interface MatchMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  message: string;
  createdAt: string;
}
export interface Application { id: string; message: string; user: { id: string; fullName: string } }

const labels = new Map<string, string>([...categories, ...directoryCategories]);
const campusDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

export function label(value: string) {
  return labels.get(value) ?? value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function reportDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? campusDate.format(date) : '';
}

export function safeLink(value?: string | null) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function textField(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

export function requestError(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !error.message.includes('\n') && !error.message.includes('prisma.')
    ? error.message : fallback;
}

interface RequestState<T> {
  key: string;
  data?: T;
  failed?: boolean;
}

export function useUtilityRequest<T>(path: string | null, token: string | undefined, revision: number, pollMs?: number) {
  const key = JSON.stringify([path, token]);
  const [state, setState] = useState<RequestState<T>>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    async function read(isRefresh = false) {
      try {
        const data = await apiRequest<T>(path!, { signal, token, renewSession: Boolean(pollMs) });
        if (!signal.aborted) setState({ key, data });
      } catch (error) {
        const accessDenied = error instanceof ApiRequestError && [401, 403, 404].includes(error.status);
        if (!signal.aborted && (!isRefresh || accessDenied)) setState({ key, failed: true });
        if (accessDenied) return;
      }
      if (pollMs && !signal.aborted) timer = window.setTimeout(() => void read(true), pollMs);
    }
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [path, token, revision, key, pollMs]);
  const current = state?.key === key ? state : undefined;
  return { ...current, loading: path !== null && !current };
}
