import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { apiRequest, getStoredSession, isHostelDeliveryPending, type HostelRequestRecord } from '../lib/api.ts';

interface PopupState {
  id: string;
  text: string;
  kind: 'success' | 'error' | 'notice';
}

export function notifyHostelRequestQueued(request: HostelRequestRecord): void {
  window.dispatchEvent(new CustomEvent('hostel-request-queued', { detail: { request } }));
}

export function notifyHostelRequestError(text: string): void {
  window.dispatchEvent(new CustomEvent('hostel-request-error', { detail: { text } }));
}

export function HostelDeliveryNotifier() {
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [hasPending, setHasPending] = useState(false);
  const pendingRequestsRef = useRef<Map<string, HostelRequestRecord>>(new Map());

  useEffect(() => {
    if (!popup) return;
    const timer = setTimeout(() => setPopup(null), 6000);
    return () => clearTimeout(timer);
  }, [popup]);

  useEffect(() => {
    function handleQueued(event: Event) {
      const detail = (event as CustomEvent<{ request?: HostelRequestRecord }>).detail;
      if (!detail?.request?.id) return;
      pendingRequestsRef.current.set(detail.request.id, detail.request);
      setHasPending(true);
    }

    function handleError(event: Event) {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      if (!detail?.text) return;
      setPopup({ id: `err-${Date.now()}`, text: detail.text, kind: 'error' });
    }

    window.addEventListener('hostel-request-queued', handleQueued);
    window.addEventListener('hostel-request-error', handleError);
    return () => {
      window.removeEventListener('hostel-request-queued', handleQueued);
      window.removeEventListener('hostel-request-error', handleError);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function checkRequests() {
      if (!getStoredSession()) return;
      try {
        const res = await apiRequest<{ requests: HostelRequestRecord[] }>('/api/v1/hostel/requests');
        if (cancelled) return;

        for (const req of res.requests) {
          if (isHostelDeliveryPending(req.deliveryStatus)) {
            pendingRequestsRef.current.set(req.id, req);
            continue;
          }
          if (pendingRequestsRef.current.has(req.id)) {
            pendingRequestsRef.current.delete(req.id);
            const roomLabel = req.roomNumber ?? req.room ?? '';
            const kindLabel = req.type === 'CLEANING' ? 'Cleaning' : 'Maintenance';
            if (req.deliveryStatus === 'SENT') {
              setPopup({
                id: `${req.id}-sent`,
                text: `WhatsApp confirmed delivery of the ${kindLabel.toLowerCase()} message for Room ${roomLabel}.`,
                kind: 'success',
              });
            } else if (req.deliveryStatus === 'FAILED') {
              setPopup({
                id: `${req.id}-failed`,
                text: `${kindLabel} message failed to send for Room ${roomLabel}.`,
                kind: 'error',
              });
            } else if (req.deliveryStatus === 'UNCONFIRMED') {
              setPopup({
                id: `${req.id}-unconfirmed`,
                text: `WhatsApp has not confirmed delivery of the ${kindLabel.toLowerCase()} message for Room ${roomLabel}.`,
                kind: 'notice',
              });
            }
          }
        }
        setHasPending(pendingRequestsRef.current.size > 0);
      } catch {
        // Ignore transient polling errors
      }
    }

    void checkRequests();
    if (!hasPending) return () => { cancelled = true; };

    const interval = setInterval(() => {
      void checkRequests();
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [hasPending]);

  if (!popup) return null;

  return (
    <div
      role={popup.kind === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className={`fixed top-4 left-1/2 z-50 flex w-[min(92vw,460px)] -translate-x-1/2 items-center gap-3.5 rounded-2xl border px-5 py-4 shadow-2xl backdrop-blur-md ${
        popup.kind === 'error'
          ? 'border-[#e5484d] bg-[#2c1619]/95 text-[#ffd7dc]'
          : popup.kind === 'notice'
            ? 'border-[#e2b958] bg-[#2b2515]/95 text-[#ffe6a2]'
            : 'border-[#30a46c] bg-[#142a20]/95 text-[#d5f7e6]'
      }`}
    >
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
          popup.kind === 'error' ? 'bg-[#e5484d]/20 text-[#ff8b94]'
            : popup.kind === 'notice' ? 'bg-[#e2b958]/20 text-[#ffe6a2]' : 'bg-[#30a46c]/20 text-[#6ee7b7]'
        }`}
      >
        {popup.kind !== 'success' ? (
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold leading-tight">
          {popup.kind === 'error' ? 'Message Failed to Send' : popup.kind === 'notice' ? 'Delivery Unconfirmed' : 'Message Delivered'}
        </p>
        <p className="mt-0.5 text-xs leading-snug opacity-90">{popup.text}</p>
      </div>
      <button
        type="button"
        onClick={() => setPopup(null)}
        aria-label="Dismiss notification"
        className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg opacity-75 hover:bg-white/10 hover:opacity-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
