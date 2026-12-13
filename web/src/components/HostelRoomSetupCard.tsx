import { useEffect, useState } from 'react';
import { DoorOpen } from 'lucide-react';
import { hostelWhatsAppPhonePattern, normalizeHostelWhatsAppPhone } from '../../../shared/hostel-whatsapp-phone.ts';
import { usePageLog } from './PageLog.tsx';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  type StoredSession,
} from '../lib/api.ts';

interface HostelRoomSetupCardProps {
  session: StoredSession | null;
  onSaved: (nextSession: StoredSession) => void;
}

export function hasSavedHostelRoom(session: StoredSession | null): boolean {
  return Boolean(session?.user.hostelBlock?.trim() && session?.user.roomNumber?.trim());
}

export function hasSavedHostelLocation(session: StoredSession | null): boolean {
  return hasSavedHostelRoom(session) && Boolean(session?.user.phone?.trim());
}

export function useSyncedHostelSession(): [
  StoredSession | null,
  React.Dispatch<React.SetStateAction<StoredSession | null>>,
] {
  const [session, setSession] = useState<StoredSession | null>(() => getStoredSession());

  useEffect(() => {
    const syncLocal = () => setSession(getStoredSession());
    window.addEventListener('vit-auth-changed', syncLocal);
    return () => window.removeEventListener('vit-auth-changed', syncLocal);
  }, []);

  useEffect(() => {
    const current = getStoredSession();
    if (!current) return;
    const controller = new AbortController();
    apiRequest<{
      user?: {
        hostelBlock?: string | null;
        roomNumber?: string | null;
        phone?: string | null;
      };
    }>('/api/v1/auth/me', { signal: controller.signal })
      .then((res) => {
        const stored = getStoredSession();
        if (controller.signal.aborted || !res.user || stored?.user.id !== current.user.id ||
            stored.user.hostelBlock !== current.user.hostelBlock || stored.user.roomNumber !== current.user.roomNumber ||
            stored.user.phone !== current.user.phone) return;
        const nextBlock = res.user.hostelBlock === undefined ? current.user.hostelBlock ?? null : res.user.hostelBlock;
        const nextRoom = res.user.roomNumber === undefined ? current.user.roomNumber ?? null : res.user.roomNumber;
        const nextPhone = res.user.phone === undefined ? current.user.phone ?? null : res.user.phone;
        if (
          nextBlock !== (current.user.hostelBlock ?? null) ||
          nextRoom !== (current.user.roomNumber ?? null) ||
          nextPhone !== (current.user.phone ?? null)
        ) {
          const updated: StoredSession = {
            ...stored,
            user: {
              ...stored.user,
              hostelBlock: nextBlock,
              roomNumber: nextRoom,
              phone: nextPhone,
            },
          };
          saveStoredSession(updated);
          setSession(updated);
        }
      })
      .catch(() => {
        // Non-critical if backend offline or mocked without /auth/me
      });
    return () => controller.abort();
  }, [session?.user.id]);

  return [session, setSession];
}

export function HostelRoomSetupCard({ session, onSaved }: HostelRoomSetupCardProps) {
  const [hostelBlock, setHostelBlock] = useState(session?.user.hostelBlock ?? '');
  const [roomNumber, setRoomNumber] = useState(session?.user.roomNumber ?? '');
  const [phone, setPhone] = useState(session?.user.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const log = usePageLog();

  if (!session || hasSavedHostelRoom(session)) {
    return null;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!session || saving) return;
    const trimmedBlock = hostelBlock.trim();
    const trimmedRoom = roomNumber.trim();
    const trimmedPhone = normalizeHostelWhatsAppPhone(phone);
    if (!trimmedBlock || !trimmedRoom || !hostelWhatsAppPhonePattern.test(trimmedPhone)) {
      setError('Please enter your hostel block, room number, and a valid WhatsApp phone number.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await apiRequest<{
        user: {
          hostelBlock?: string | null;
          roomNumber?: string | null;
          phone?: string | null;
        };
      }>('/api/v1/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          hostelBlock: trimmedBlock,
          roomNumber: trimmedRoom,
          phone: trimmedPhone,
        }),
      });

      const nextSession: StoredSession = {
        ...session,
        user: {
          ...session.user,
          hostelBlock: res.user.hostelBlock ?? trimmedBlock,
          roomNumber: res.user.roomNumber ?? trimmedRoom,
          phone: res.user.phone ?? trimmedPhone,
        },
      };
      saveStoredSession(nextSession);
      onSaved(nextSession);
    } catch (err: unknown) {
      log({ text: err instanceof Error ? err.message : 'Unable to save hostel details.', error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSave(e)} className="dash-card dash-form">
      <div className="dash-row">
        <DoorOpen aria-hidden="true" />
        <h2>One-Time Hostel Room Setup</h2>
      </div>
      <p className="dash-meta">
        Tell us your hostel block, room number, and WhatsApp phone number once. It will be saved to
        your account and used to verify group membership and dispatch cleaning/maintenance messages.
      </p>

      {error && (
        <div role="alert" className="dash-feedback dash-error">
          {error}
        </div>
      )}

      <div className="dash-form-fields sm:grid-cols-3">
        <label>
          <span>Which block are you in?</span>
          <input
            type="text"
            required
            maxLength={40}
            value={hostelBlock}
            onChange={(e) => setHostelBlock(e.target.value)}
            placeholder="e.g. MH-Q or LH-G"
            aria-label="Hostel block"
          />
        </label>
        <label>
          <span>What is your room number?</span>
          <input
            type="text"
            required
            maxLength={20}
            value={roomNumber}
            onChange={(e) => setRoomNumber(e.target.value)}
            placeholder="e.g. 312"
            aria-label="Room number"
          />
        </label>
        <label>
          <span>WhatsApp phone number</span>
          <input
            type="tel"
            autoComplete="tel"
            required
            minLength={7}
            maxLength={20}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. +91 9876543210"
            aria-label="WhatsApp phone number"
          />
        </label>
      </div>

      <button
        type="submit"
        disabled={saving || !hostelBlock.trim() || !roomNumber.trim() || !hostelWhatsAppPhonePattern.test(normalizeHostelWhatsAppPhone(phone))}
        className="dash-button dash-primary justify-self-start"
      >
        {saving ? 'Saving...' : 'Save Block & Room'}
      </button>
    </form>
  );
}
