import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { Smartphone } from 'lucide-react';
import { normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.ts';
import { apiRequest, ApiRequestError } from '../lib/api.ts';
import { dashboardError } from './DashboardPage.tsx';

type DeviceState =
  | { state: 'ready' | 'connecting' | 'waiting' | 'code_pending' }
  | { state: 'qr'; image: string }
  | { state: 'code'; code: string };

const devicePath = '/api/v1/hostel/admin/whatsapp-device';

export function HostelWhatsAppDevice({ inline = false, qrOnly = false, onVerify, verifyBusy = false, verifyLabel }: {
  inline?: boolean; qrOnly?: boolean; onVerify?: () => void; verifyBusy?: boolean; verifyLabel?: string;
}) {
  const [grant] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get(qrOnly ? 'qr' : 'hostel-pairing'));
  const [open, setOpen] = useState(qrOnly || Boolean(grant));
  const [denied, setDenied] = useState(false);
  const [method, setMethod] = useState<'qr' | 'phone'>('qr');
  const [phone, setPhone] = useState('');
  const [device, setDevice] = useState<DeviceState>();
  const [busy, setBusy] = useState(Boolean(grant));
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const canPair = !denied && (!qrOnly || Boolean(grant));

  const openFromLink = useEffectEvent(() => void loadDevice());
  useEffect(() => {
    let disposed = false;
    if (grant) queueMicrotask(() => { if (!disposed) openFromLink(); });
    return () => {
      disposed = true;
      active.current?.abort();
      active.current = null;
    };
  }, [grant]);
  useEffect(() => {
    if (device?.state !== 'code') return;
    const expiry = window.setTimeout(() => setDevice({ state: 'waiting' }), 180_000);
    return () => window.clearTimeout(expiry);
  }, [device]);

  async function loadDevice(number?: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setDenied(false);
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<DeviceState>(qrOnly ? '/api/v1/hostel/operator/whatsapp-qr' : devicePath, {
        ...(!qrOnly && number ? { method: 'POST', body: JSON.stringify({ phone: number }) } : {}),
        ...(grant ? { headers: qrOnly ? { Authorization: `Bearer ${grant}` } : { 'X-Hostel-Pairing-Grant': grant } } : {}),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(number ? 48_000 : 12_000)]),
      });
      if (!controller.signal.aborted) {
        setDevice(previous => result.state === 'code_pending' && previous?.state === 'code' ? previous : result);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err instanceof ApiRequestError && err.status === 403) {
          setDenied(true);
          setDevice(undefined);
        }
        setError(dashboardError(err, 'Could not reach the WhatsApp sender.'));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function togglePairing() {
    setOpen(!open);
    if (!open) {
      setMethod('qr');
      void loadDevice();
      return;
    }
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setDevice(device?.state === 'ready' ? device : undefined);
    setPhone('');
    setError('');
  }

  function requestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const number = normalizeHostelWhatsAppPhone(phone);
    if (!/^\+[1-9]\d{7,14}$/.test(number)) {
      setError('Enter the sender’s WhatsApp number with its country code.');
      return;
    }
    void loadDevice(number);
  }

  const ready = device?.state === 'ready';
  const connecting = device?.state === 'connecting';
  const showCode = method === 'phone' && device?.state === 'code';

  return (
    <section className={inline ? 'hostel-device-inline dash-form' : 'dash-card dash-form'} aria-labelledby="hostel-whatsapp-device-title">
      <header className="dash-row dash-between">
        <div className="dash-row">
          <Smartphone aria-hidden="true" />
          {inline ? <h3 id="hostel-whatsapp-device-title">Hostel WhatsApp sender</h3> :
            <h2 id="hostel-whatsapp-device-title">Hostel WhatsApp sender</h2>}
          {ready && <span className="dash-chip dash-chip-good">Connected</span>}
        </div>
        {!qrOnly && <button type="button" className="dash-button" aria-expanded={open}
          aria-controls="hostel-whatsapp-device-panel" onClick={togglePairing}>
          {open ? 'Close device linking' : 'Reconnect WhatsApp sender'}
        </button>}
      </header>
      <div id="hostel-whatsapp-device-panel" className={open ? 'dash-form' : undefined} hidden={!open}>
        <p role="status" className="dash-meta">
          {!canPair ? (qrOnly ? 'Open a current private QR link from the hostel operator.' :
            'Pairing is available to the designated hostel sender operator.') :
            ready ? 'The hostel sender is connected. You can check group membership again.' :
            connecting ? 'WhatsApp approved the link. Check the connection again in a moment.' :
              busy ? 'Checking the WhatsApp sender…' : 'Use the dedicated WhatsApp account for hostel notifications.'}
        </p>
        {canPair && !ready && !connecting && (!busy || device) && <>
          {method === 'qr' ? <>
            <p className="dash-meta">On the sender’s phone, open WhatsApp → Linked Devices → Link a Device. If the scan fails, refresh the QR and scan again.</p>
            {device?.state === 'qr' && <img className="hostel-device-qr"
              src={`data:image/svg+xml;base64,${device.image}`} width={220} height={220}
              alt="Device linking QR code to scan in WhatsApp" />}
            {device?.state === 'waiting' && <p className="dash-meta">The QR isn’t ready yet. Try refreshing it in a moment.</p>}
            {(device?.state === 'code_pending' || device?.state === 'code') &&
              <p className="dash-meta">A phone code is active. Finish linking with it or refresh the QR after it expires.</p>}
            <div className="dash-row dash-form-actions">
              <button type="button" className="dash-button" disabled={busy} onClick={() => void loadDevice()}>
                {busy ? 'Checking sender…' : 'Refresh QR'}
              </button>
              {!qrOnly && <button type="button" className="dash-button" disabled={busy} onClick={() => { setMethod('phone'); setError(''); }}>
                Link with phone number
              </button>}
            </div>
          </> : <>
            <form className="dash-form" onSubmit={requestCode}>
              <div className="dash-form-fields">
                <label>
                  <span>Sender’s WhatsApp number</span>
                  <input type="tel" autoComplete="off" placeholder="+91 9876543210" required maxLength={24}
                    value={phone} disabled={busy} onChange={event => { setPhone(event.target.value); setError(''); }} />
                </label>
              </div>
              <div className="dash-row dash-form-actions">
                <button type="submit" className="dash-button dash-primary" disabled={busy}>
                  {busy ? 'Checking sender…' : showCode ? 'Get a new code' : 'Get linking code'}
                </button>
                <button type="button" className="dash-button" disabled={busy}
                  onClick={() => { setMethod('qr'); void loadDevice(); }}>Use QR code</button>
              </div>
            </form>
            {showCode && <div className="dash-form" role="status">
              <strong className="hostel-device-code">{device.code.slice(0, 4)}-{device.code.slice(4)}</strong>
              <p className="dash-meta">In WhatsApp, open Linked Devices → Link a Device → Link with phone number instead. Enter the code within three minutes.</p>
            </div>}
          </>}
        </>}
        {canPair && !ready && (connecting || device?.state === 'qr' || device?.state === 'code_pending' || showCode) &&
          <button type="button" className="dash-button justify-self-start" disabled={busy} onClick={() => void loadDevice()}>
            Check connection
          </button>}
        {error && <p role="alert" className="dash-error">{error}</p>}
      </div>
      {onVerify && <button type="button" className="dash-button dash-primary justify-self-start" disabled={verifyBusy} onClick={onVerify}>
        {verifyLabel ?? 'Verify WhatsApp'}
      </button>}
    </section>
  );
}
