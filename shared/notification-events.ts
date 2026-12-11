export const portalLogEventTypes = [
  'VTOP_SYNCED', 'VTOP_SYNC_COMPLETE', 'NS_AUTOFILL_SUCCESS',
  'NS_AUTOFILL_UNCONFIRMED', 'NS_AUTOFILL_FAILED',
] as const;
export const portalRegistrationLogPrefix = 'Registered on VTOP:';
export const landingLogEventTypes = [...portalLogEventTypes, 'CHOTA_DHOBI_CONNECTED'] as const;
export const lostFoundMessageEvent = 'LOST_FOUND_CONTACT';
export const lostFoundPostedEvent = 'lost-found-posted';

export function isPortalLog(alert: { eventType: string; title: string }) {
  return portalLogEventTypes.some((type) => type === alert.eventType) ||
    (alert.eventType === 'EVENT_REGISTERED' && alert.title.startsWith(portalRegistrationLogPrefix));
}

export function isLandingLog(alert: { eventType: string; title: string }) {
  return isPortalLog(alert) || alert.eventType === 'CHOTA_DHOBI_CONNECTED';
}

export interface RequestPriority {
  id: string;
  createdAt: string | null;
}

export function compareRequestPriority(a?: RequestPriority, b?: RequestPriority) {
  if (!a || !b) return Number(Boolean(b)) - Number(Boolean(a));
  if (a.createdAt === null || b.createdAt === null) {
    return Number(a.createdAt === null) - Number(b.createdAt === null) || a.id.localeCompare(b.id);
  }
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}
