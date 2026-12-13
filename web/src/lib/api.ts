import { dashboardPreviewResponse } from './dashboard-preview.ts';
import type { RequestPriority } from '../../../shared/notification-events.ts';
import { vtopInteractiveSignInCode, vtopRetryMessage, vtopUserMessage, vtopVerificationMessage } from '../../../shared/vtop-feedback.ts';

const AUTH_STORAGE_KEY = 'vit_campus_session';
export const TIMETABLE_REAUTH_KEY = 'vitsy-return-to-timetable';
export const vtopFeedsEndpoint = '/api/v1/integration/vtop/feeds';
export const VIT_ALLOWED_DOMAINS = ['vitstudent.ac.in', 'vit.ac.in'] as const;

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export function updateTimetableReauthIntent(enabled: boolean): void {
  try {
    if (enabled) sessionStorage.setItem(TIMETABLE_REAUTH_KEY, '1');
    else sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
  } catch {
    // Storage denial should not prevent sign-in.
  }
}

export function hasTimetableReauthIntent(): boolean {
  try {
    return sessionStorage.getItem(TIMETABLE_REAUTH_KEY) === '1';
  } catch {
    return false;
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    vitEmail: string;
    fullName: string;
    role: string;
    regNo?: string | null;
    branch?: string | null;
    semester?: number | null;
    hostelBlock?: string | null;
    roomNumber?: string | null;
    phone?: string | null;
  };
}

export function hasValidVitSession(session: StoredSession | null): session is StoredSession {
  return Boolean(
    session?.accessToken?.trim() &&
    session.user?.id &&
    isAllowedCampusEmail(session.user.vitEmail ?? '', VIT_ALLOWED_DOMAINS)
  );
}

function clearCachedClientState(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(TIMETABLE_REAUTH_KEY);
    sessionStorage.removeItem('vitsy-dashboard-preview');
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = sessionStorage.key(i);
      if (key?.startsWith('vitsy-private-timetable:')) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

export function getStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!hasValidVitSession(parsed)) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!hasValidVitSession(session)) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      clearCachedClientState();
    } else {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vit-auth-changed'));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function isAllowedCampusEmail(email: string, allowedDomains: readonly string[]): boolean {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return false;
  }
  return allowedDomains.map((d) => d.trim().toLowerCase().replace(/^@+/, '')).includes(parts[1]);
}

export class ApiRequestError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const pendingRefreshes = new Map<string, Promise<StoredSession | null>>();

async function refreshSession(previous: StoredSession): Promise<StoredSession | null> {
  const session = getStoredSession();
  if (session?.user.id !== previous.user.id) return null;
  if (session.accessToken !== previous.accessToken) return session;
  if (!session.refreshToken) return null;
  try {
    const res = await fetch(resolveApiUrl('/api/v1/auth/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      accessToken?: string;
      refreshToken?: string;
    };
    if (!data.accessToken) return null;
    const latest = getStoredSession();
    if (latest?.user.id !== previous.user.id) return null;
    if (latest.accessToken !== session.accessToken || latest.refreshToken !== session.refreshToken) return latest;
    const updated: StoredSession = {
      ...latest,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken ?? session.refreshToken,
    };
    saveStoredSession(updated);
    return updated;
  } catch {
    return null;
  }
}

function tryRefreshSession(session: StoredSession) {
  const pending = pendingRefreshes.get(session.user.id);
  if (pending) return pending;
  const refresh = () => refreshSession(session);
  const task = Promise.resolve(navigator.locks ? navigator.locks.request('vitsy-auth-refresh', refresh) : refresh())
    .finally(() => pendingRefreshes.delete(session.user.id));
  pendingRefreshes.set(session.user.id, task);
  return task;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string; renewSession?: boolean } = {}
): Promise<T> {
  const preview = dashboardPreviewResponse(path, options);
  if (preview) return preview as T;
  const { token: suppliedToken, renewSession, ...request } = options;
  const session = getStoredSession();
  const token = suppliedToken ?? session?.accessToken;
  const headers = new Headers(request.headers);
  const customAuthorization = headers.has('Authorization');
  if (!headers.has('Content-Type') && request.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !customAuthorization) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const targetUrl = resolveApiUrl(path);
  const isVtopRequest = path.startsWith('/api/v1/integration/vtop/');
  let res = await fetch(targetUrl, {
    ...request,
    ...(token ? { cache: request.cache ?? 'no-store' } : {}),
    headers,
  });

  if (res.status === 401 && session && session.accessToken === token && !customAuthorization &&
    (!suppliedToken || renewSession) && path !== '/api/v1/auth/refresh') {
    request.signal?.throwIfAborted();
    const refreshed = await tryRefreshSession(session);
    if (refreshed) {
      request.signal?.throwIfAborted();
      const retryHeaders = new Headers(headers);
      retryHeaders.set('Authorization', `Bearer ${refreshed.accessToken}`);
      res = await fetch(targetUrl, { ...request, cache: request.cache ?? 'no-store', headers: retryHeaders });
    }
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new ApiRequestError(res.status, isVtopRequest && res.status >= 500 ? vtopRetryMessage : `Request failed (${res.status})`);
      }
      throw new Error('Server returned an unexpected non-JSON response.');
    }
  }

  if (!res.ok) {
    const errObj = parsed.error as { message?: string; code?: string } | undefined;
    const rawMessage = errObj?.message ?? `Request failed (${res.status})`;
    const portalMessage = errObj?.code === vtopInteractiveSignInCode ? vtopVerificationMessage : vtopUserMessage(rawMessage);
    const message = isVtopRequest && res.status >= 500 && portalMessage === rawMessage ? vtopRetryMessage : portalMessage;
    if (res.status === 401 && token && !suppliedToken && !customAuthorization && !path.includes('/integration/vtop') && !path.startsWith('/__vitsy/')) {
      saveStoredSession(null);
    }
    throw new ApiRequestError(res.status, message, errObj?.code);
  }

  return parsed as T;
}

const photoExtensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const UTILITY_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export async function uploadHostelMaintenancePhoto(file: File): Promise<string> {
  return uploadUtilityPhoto(file, 'hostel');
}

export async function uploadUtilityPhoto(file: File, folder: 'hostel' | 'lost-found'): Promise<string> {
  const extension = Object.hasOwn(photoExtensions, file.type) ? photoExtensions[file.type] : undefined;
  if (!extension) {
    throw new Error('Photo must be a JPEG, PNG, or WebP image.');
  }
  if (file.size < 1 || file.size > UTILITY_PHOTO_MAX_BYTES) {
    throw new Error('Photo must be no larger than 5 MB.');
  }

  const signed = await apiRequest<{ path: string; signedUrl: string }>(
    '/api/v1/utilities/storage/signed-upload',
    {
      method: 'POST',
      body: JSON.stringify({
        folder,
        fileName: folder === 'lost-found' ? `photo.${extension}` : file.name,
      }),
    }
  );

  const uploadRes = await fetch(signed.signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type },
    body: file,
  });
  if (!uploadRes.ok) {
    throw new Error(`Photo upload failed (${uploadRes.status}).`);
  }

  return signed.path;
}

export interface NavigationConfigResponse {
  mapUrl: string;
  embedMode: 'iframe';
  allowPermissions: string[];
  features: string[];
}

export interface BuildingFloorSummary {
  id: string;
  floorNumber: number;
  label: string;
  blueprintUrl: string | null;
}

export interface BuildingRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  latitude: number;
  longitude: number;
  totalFloors: number;
  floors: BuildingFloorSummary[];
}

export interface NavNodeRecord {
  id: string;
  floorId: string;
  code: string;
  label: string;
  type: string;
  x: number;
  y: number;
  floorLabel?: string;
  floorNumber?: number;
}

export interface IndoorRouteStep {
  fromNode: NavNodeRecord;
  toNode: NavNodeRecord;
  edgeType: string;
  distanceMeters: number;
  instruction: string;
}

export interface IndoorRouteResponse {
  mapUrl?: string;
  found: boolean;
  accessibleOnly: boolean;
  totalDistanceMeters: number;
  estimatedWalkSeconds: number;
  steps: IndoorRouteStep[];
}

export interface MessRecord {
  id: string;
  code: string;
  name: string;
  block: string;
  type: string;
  timings: Record<string, string>;
  mapPoiId?: string;
  queue: {
    estimatedWaitMinutes: number;
    crowdLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    sampleCount: number;
  };
  ratingSummary: {
    average: number | null;
    reviewCount: number;
  };
}

export interface MessMenuRecord {
  id: string;
  messId: string;
  dayOfWeek: number;
  mealType: 'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER';
  items: string[];
}

export interface MessCreditListingRecord {
  id: string;
  mealType: string;
  validDate: string;
  creditsCount: number;
  askingPriceInr: number;
  notes: string | null;
  contactHint: string | null;
  status: string;
  mess: { id: string; name: string; block: string; type: string };
  seller: { id: string; fullName: string; regNo: string | null };
  _count: { inquiries: number };
}

export interface MessCreditBalanceRecord {
  id?: string;
  messId: string;
  messCode?: string;
  messName?: string;
  block?: string;
  type?: string;
  remainingCredits: number;
  mess?: { id: string; code?: string; name: string; block: string; type: string };
}

export interface MessCreditTransactionRecord {
  id: string;
  listingId: string;
  creditsCount: number;
  amountInr: number;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  mess: { id: string; name: string; block: string };
  seller: { id: string; fullName: string; phone?: string | null };
  buyer: { id: string; fullName: string };
}

export interface MonthlyCreditSummary {
  totalCredits: number;
  remainingCredits: number;
  currentMonth: string;
  renewed?: boolean;
}

export interface MessCreditUsageLogRecord {
  id: string;
  messId?: string | null;
  consumedDate: string;
  items: string[];
  creditsUsed: number;
  remainingCredits: number;
  source: 'BILL_SCAN' | 'MANUAL' | string;
  rawBillText?: string | null;
}

export interface ScannedMessBillResult {
  rawText: string;
  items: string[];
  creditsUsed: number | null;
  creditsLeft: number | null;
  consumedDate: string | null;
  warnings?: string[];
}

export interface SharedNoteRecord {
  id: string;
  facultyName: string;
  title: string;
  moduleTag: string | null;
  fileUrl: string;
  upvoteCount: number;
  createdAt?: string;
  course: { id: string; code: string; title: string };
  uploader: { id: string; fullName: string };
}

export interface StudyGroupRecord {
  id: string;
  name: string;
  description: string;
  dayOfWeek: number | null;
  startMinute: number | null;
  endMinute: number | null;
  location: string | null;
  maxMembers: number;
  course: { id: string; code: string; title: string };
  _count: { members: number };
}

export interface LostFoundRecord {
  id: string;
  kind: 'LOST' | 'FOUND';
  title: string;
  description: string;
  category: string;
  locationNote: string | null;
  status: string;
  createdAt: string;
  building: { id: string; code: string; name: string } | null;
  reporter: { id: string; fullName: string };
}

export interface CollaboratorRecord {
  id: string;
  title: string;
  description: string;
  domain: string;
  skillsNeeded: string[];
  teamSizeMax: number;
  author: { id: string; fullName: string; branch: string | null };
  _count: { interests: number };
}

export interface TransportRouteRecord {
  id: string;
  name: string;
  origin: string;
  destination: string;
  scheduleTimes: string[];
  notes: string | null;
}

export interface CampusEventRecord {
  id: string;
  title: string;
  description: string;
  venue: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  registeredCount: number;
  seatsRemaining: number;
  registrationUrl: string | null;
  externalSource?: string | null;
  externalEventId?: string | null;
  club: { id: string; name: string; category: string } | null;
  building: { id: string; code: string; name: string } | null;
}

export interface MeetupRecord {
  id: string;
  title: string;
  category: string;
  location: string;
  meetupAt: string;
  maxPeople: number;
  notes: string | null;
  creator: { id: string; fullName: string };
  _count: { participants: number };
}

export interface LaundryFacilityRecord {
  id: string;
  code: string;
  name: string;
  blockCode: string;
  totalMachines: number;
  availableMachines: number;
  status: 'AVAILABLE' | 'BUSY' | 'MAINTENANCE';
  source: string;
  updatedAt: string;
}

export interface CampusFacilityRecord {
  id: string;
  name: string;
  category: string;
  locationText: string;
  openHours: string;
  isAvailable: boolean | null;
  aliases?: string[];
  sourceUrl?: string;
  mapLabel?: string;
  building: { id: string; code: string; name: string } | null;
}

export interface NotificationRecord {
  id: string;
  module: string;
  eventType: string;
  title: string;
  body: string;
  matchesRequirement: boolean;
  requirementReason: string | null;
  tier: number;
  surface: string;
  isFlagged: boolean;
  isRead: boolean;
  payload?: { matchId?: string; itemId?: string; lostItemId?: string; foundItemId?: string; eventId?: string } | null;
  requestPriority?: RequestPriority;
  createdAt: string;
}

export interface AuthConfigResponse {
  googleEnabled: boolean;
  restrictToVitDomains: boolean;
  allowedDomains: string[];
}

export interface GoogleOAuthUrlResponse {
  url: string;
  restrictToVitDomains: boolean;
  allowedDomains: string[];
}

export interface HostelRequestRecord {
  id: string;
  type: 'CLEANING' | 'MAINTENANCE';
  room?: string;
  roomNumber?: string;
  category: string | null;
  description: string | null;
  createdAt: string;
  deliveryStatus: string;
}

export function isHostelDeliveryPending(status: string) {
  return status === 'PENDING' || status === 'AWAITING_CONFIRMATION';
}

export interface VtopStatusResponse {
  connected: boolean;
  hasActiveSession?: boolean;
  savedCredentials: boolean;
  vtopUsername: string | null;
  portal: 'VTOP' | 'EVENTS_PORTAL';
  lastSyncedAt: string | null;
}

export interface VtopConnectResponse {
  status: 'CONNECTED' | 'CAPTCHA_REQUIRED';
  portal: 'VTOP' | 'EVENTS_PORTAL';
  challengeId?: string;
  username?: string;
  captchaDataUrl?: string;
  savedCredentials: boolean;
  syncedEventsCount: number;
  events: Array<{
    id: string;
    title: string;
    venue: string;
    startsAt: string;
    externalSource: string | null;
  }>;
  message: string;
}
