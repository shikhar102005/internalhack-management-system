import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { isHostelDeliveryPending, type HostelRequestRecord } from '../lib/api.ts';

interface PopupState {
  id: string;
  text: string;
  kind: 'success' | 'error' | 'notice';
}

export function notifyHostelDeliveryUpdate(request: HostelRequestRecord): void {
  window.dispatchEvent(new CustomEvent('hostel-delivery-update', { detail: request }));
}

export function notifyHostelRequestError(text: string): void {
  window.dispatchEvent(new CustomEvent('hostel-request-error', { detail: { text } }));
}

export function HostelDeliveryNotifier() {
  const [popup, setPopup] = useState<PopupState | null>(null);

  useEffect(() => {
    if (!popup) return;
    const timer = setTimeout(() => setPopup(null), 6000);
    return () => clearTimeout(timer);
  }, [popup]);

  useEffect(() => {
    function handleDelivery(event: Event) {
      const request = (event as CustomEvent<HostelRequestRecord>).detail;
      if (!request || isHostelDeliveryPending(request.deliveryStatus)) return;
      const label = request.type === 'CLEANING' ? 'Cleaning' : 'Maintenance';
      const room = request.roomNumber ?? request.room;
      if (request.deliveryStatus === 'SENT') {
        setPopup({ id: request.id, text: label + ' message delivered for Room ' + room + '.', kind: 'success' });
      } else if (request.deliveryStatus === 'FAILED') {
        setPopup({ id: request.id, text: label + ' message failed to send for Room ' + room + '.', kind: 'error' });
      } else if (request.deliveryStatus === 'UNCONFIRMED') {
        setPopup({ id: request.id, text: 'WhatsApp has yet to confirm delivery for Room ' + room + '.', kind: 'notice' });
      }
    }

    function handleError(event: Event) {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      if (!detail?.text) return;
      setPopup({ id: `err-${Date.now()}`, text: detail.text, kind: 'error' });
    }

    window.addEventListener('hostel-delivery-update', handleDelivery);
    window.addEventListener('hostel-request-error', handleError);
    return () => {
      window.removeEventListener('hostel-delivery-update', handleDelivery);
      window.removeEventListener('hostel-request-error', handleError);
    };
  }, []);

  if (!popup) return null;

  return (
    <div role={popup.kind === 'error' ? 'alert' : 'status'} className="dash-card hostel-delivery-toast">
      <div className={popup.kind === 'error' ? 'dash-row dash-error' : 'dash-row'}>
        {popup.kind === 'success' ? <CheckCircle2 aria-hidden="true" /> : <AlertCircle aria-hidden="true" />}
        <div>
          <strong>{popup.kind === 'error' ? 'Message failed to send' : popup.kind === 'notice' ? 'Delivery unconfirmed' : 'Message delivered'}</strong>
          <p className="dash-meta">{popup.text}</p>
        </div>
      </div>
      <button type="button" className="dash-icon-button" onClick={() => setPopup(null)} aria-label="Dismiss notification">
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
