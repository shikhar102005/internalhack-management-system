export const vtopPortalUrl = 'https://vtop.vit.ac.in/vtop/login';
export const vtopFeedEndpoint = '/__vitsy/vtop-events';

export interface VtopEvent {
  id: string;
  title: string;
  organizer: string | null;
  venue: string | null;
  eventDate: string | null;
  eventTime: string | null;
  registrationDate: string | null;
  registered?: boolean;
}

export interface VtopSnapshot {
  capturedAt: string;
  events: VtopEvent[];
}

export interface VtopFeed {
  state: 'ready' | 'not-connected' | 'needs-sign-in' | 'unavailable';
  snapshot: VtopSnapshot | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function field(value: unknown, limit = 240) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || null : null;
}

function parseVtopSnapshot(data: unknown): VtopSnapshot {
  if (!isRecord(data) || data.source !== 'VTOP' || data.version !== 1 ||
    typeof data.capturedAt !== 'string' || !Number.isFinite(Date.parse(data.capturedAt)) ||
    !Array.isArray(data.events) || data.events.length > 1000) {
    throw new Error('Invalid VTOP snapshot');
  }

  const events = new Map<string, VtopEvent>();
  for (const row of data.events as unknown[]) {
    if (!isRecord(row)) throw new Error('Invalid VTOP event');
    const id = field(row.id, 160);
    const title = field(row.title);
    if (!id || !title) throw new Error('Missing VTOP event title or ID');
    events.set(id, {
      id, title, organizer: field(row.organizer), venue: field(row.venue),
      eventDate: field(row.eventDate), eventTime: field(row.eventTime), registrationDate: field(row.registrationDate),
      ...(row.registered === true ? { registered: true } : {}),
    });
  }
  return { capturedAt: data.capturedAt, events: [...events.values()] };
}

export function parseVtopFeed(data: unknown): VtopFeed {
  if (!isRecord(data) || (data.state !== 'ready' && data.state !== 'not-connected' &&
    data.state !== 'needs-sign-in' && data.state !== 'unavailable')) throw new Error('Invalid VTOP feed');
  const snapshot = data.snapshot === null ? null : parseVtopSnapshot(data.snapshot);
  if (data.state === 'ready' && !snapshot) throw new Error('VTOP feed is missing its snapshot');
  return { state: data.state, snapshot };
}

const demoEvents = [
  { id: 'demo-robotics', title: 'Robotics Open Lab', organizer: 'Robotics Club', venue: 'Technology Tower', eventTime: '10:00 AM – 12:00 PM', daysFromNow: 2 },
  { id: 'demo-design', title: 'Campus Design Jam', organizer: 'Design Community', venue: 'Pearl Research Park', eventTime: '02:00 PM – 05:00 PM', daysFromNow: 4 },
  { id: 'demo-coding', title: 'Competitive Coding Clinic', organizer: 'Computing Society', venue: 'Silver Jubilee Tower', eventTime: '04:00 PM – 06:00 PM', daysFromNow: 6 },
];

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});

export function createVtopDemoEvents(now = Date.now()): VtopEvent[] {
  return demoEvents.map(({ daysFromNow, ...event }) => ({
    ...event,
    eventDate: dateFormat.format(now + daysFromNow * 86_400_000),
    registrationDate: dateFormat.format(now + (daysFromNow - 1) * 86_400_000),
  }));
}
