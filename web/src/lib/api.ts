import { dashboardPreviewResponse } from './dashboard-preview.ts';

const AUTH_STORAGE_KEY = 'vit_campus_session';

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
  };
}

export function getStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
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

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<T> {
  const preview = dashboardPreviewResponse(path, options);
  if (preview) return preview as T;
  const session = getStoredSession();
  const token = options.token ?? session?.accessToken;
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new Error(`Request failed (${res.status})`);
      }
      throw new Error('Server returned an unexpected non-JSON response.');
    }
  }

  if (!res.ok) {
    const errObj = parsed.error as { message?: string } | undefined;
    const message = errObj?.message ?? `Request failed (${res.status})`;
    if (res.status === 401 && token && !path.includes('/integration/vtop')) {
      saveStoredSession(null);
    }
    throw new Error(message);
  }

  return parsed as T;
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

export interface SharedNoteRecord {
  id: string;
  facultyName: string;
  title: string;
  moduleTag: string | null;
  fileUrl: string;
  upvoteCount: number;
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

export interface MarketplaceRecord {
  id: string;
  title: string;
  description: string;
  category: string;
  priceInr: number;
  isExchange: boolean;
  condition: string;
  status: string;
  seller: { id: string; fullName: string; regNo: string | null };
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

export interface CabQuote {
  provider: 'Uber' | 'Ola' | 'Rapido';
  rideTier: string;
  estimatedFareInr: number;
  fareRangeInr: { min: number; max: number };
  etaMinutes: number;
  surgeMultiplier: number;
  redirectUrl: string;
  isLowest: boolean;
}

export interface CabComparisonResponse {
  distanceKm: number;
  estimatedDurationMinutes: number;
  lowestQuote: CabQuote;
  quotes: CabQuote[];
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
  isAvailable: boolean;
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
  roomNumber: string;
  category: string | null;
  description: string | null;
  createdAt: string;
  deliveryStatus: string;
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
