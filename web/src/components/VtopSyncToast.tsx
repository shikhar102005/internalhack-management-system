import { Link, useLocation } from 'react-router-dom';
import { Loader2, ShieldAlert, X } from 'lucide-react';
import { dismissVtopSyncToast, useVtopSyncState } from '../lib/vtop-sync.ts';

export function VtopSyncToast() {
  const { busy, activeTask, toast } = useVtopSyncState();
  const location = useLocation();
  const onNotificationsPage = location.pathname.includes('/dashboard/notifications');

  // Show a compact floating progress indicator when syncing in background on another page
  if (busy && !onNotificationsPage) {
    const label =
      activeTask === 'timetable'
        ? 'Syncing VTOP timetable in background…'
        : activeTask === 'events'
          ? 'Syncing VTOP events in background…'
          : 'Connecting to VTOP in background…';

    return (
      <aside
        aria-live="polite"
        className="fixed bottom-5 right-5 z-50 w-[min(360px,calc(100vw-24px))]"
      >
        <div className="dash-card dash-row" style={{ boxShadow: '4px 4px 0 #111' }}>
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span className="text-xs font-semibold">{label}</span>
        </div>
      </aside>
    );
  }

  if (!toast || onNotificationsPage) return null;

  const showAction = Boolean(toast.actionTo && toast.actionLabel);

  return (
    <aside
      role="alert"
      className="fixed bottom-5 right-5 z-50 w-[min(390px,calc(100vw-24px))]"
    >
      <div className="dash-card dash-form" style={{ boxShadow: '5px 5px 0 #111' }}>
        <div className="dash-row dash-between">
          <div className="dash-row">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="dash-chip dash-chip-warn">
              {toast.title}
            </span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => dismissVtopSyncToast()}
            className="dash-button"
            style={{ minHeight: '28px', padding: '2px 8px' }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <p className="dash-notification-body text-xs">{toast.message}</p>

        {showAction && toast.actionTo && toast.actionLabel && (
          <div className="dash-row justify-end">
            <Link
              to={toast.actionTo}
              onClick={() => dismissVtopSyncToast()}
              className="dash-button dash-primary"
              style={{ minHeight: '30px', padding: '4px 10px' }}
            >
              {toast.actionLabel}
            </Link>
          </div>
        )}
      </div>
    </aside>
  );
}
