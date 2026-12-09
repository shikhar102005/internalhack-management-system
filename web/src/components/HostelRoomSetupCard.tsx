import { useEffect, useState } from 'react';
import { DoorOpen } from 'lucide-react';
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

export function hasSavedHostelLocation(session: StoredSession | null): boolean {
  return Boolean(
    session?.user.hostelBlock?.trim() &&
      session?.user.roomNumber?.trim() &&
      session?.user.phone?.trim()
  );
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
    let active = true;
    apiRequest<{
      user?: {
        hostelBlock?: string | null;
        roomNumber?: string | null;
        phone?: string | null;
      };
    }>('/api/v1/auth/me')
      .then((res) => {
        if (!active || !res.user) return;
        const nextBlock = res.user.hostelBlock ?? current.user.hostelBlock ?? null;
        const nextRoom = res.user.roomNumber ?? current.user.roomNumber ?? null;
        const nextPhone = res.user.phone ?? current.user.phone ?? null;
        if (
          nextBlock !== (current.user.hostelBlock ?? null) ||
          nextRoom !== (current.user.roomNumber ?? null) ||
          nextPhone !== (current.user.phone ?? null)
        ) {
          const updated: StoredSession = {
            ...current,
            user: {
              ...current.user,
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
    return () => {
      active = false;
    };
  }, []);

  return [session, setSession];
}

export function HostelRoomSetupCard({ session, onSaved }: HostelRoomSetupCardProps) {
  const [hostelBlock, setHostelBlock] = useState(session?.user.hostelBlock ?? '');
  const [roomNumber, setRoomNumber] = useState(session?.user.roomNumber ?? '');
  const [phone, setPhone] = useState(session?.user.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!session || hasSavedHostelLocation(session)) {
    return null;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!session || saving) return;
    const trimmedBlock = hostelBlock.trim();
    const trimmedRoom = roomNumber.trim();
    const trimmedPhone = phone.trim();
    if (!trimmedBlock || !trimmedRoom || trimmedPhone.length < 7) {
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
      setError(err instanceof Error ? err.message : 'Unable to save hostel details');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="vitsy-card space-y-3 rounded-lg border border-[#4ca1fe]/50 bg-[#0c111a] p-5 text-xs"
    >
      <div className="flex items-center gap-2">
        <DoorOpen className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
        <h2 className="font-anton text-base tracking-wide text-white">
          One-Time Hostel Room Setup
        </h2>
      </div>
      <p className="text-[#d4d4dc]">
        Tell us your hostel block, room number, and WhatsApp phone number once. It will be saved to
        your account and used to verify group membership and dispatch cleaning/maintenance messages.
      </p>

      {error && (
        <div
          role="alert"
          className="rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-3 py-2 text-xs text-[#ff9aa2]"
        >
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="block font-semibold text-white">Which block are you in?</span>
          <input
            type="text"
            required
            maxLength={40}
            value={hostelBlock}
            onChange={(e) => setHostelBlock(e.target.value)}
            placeholder="e.g. MH-Q or LH-G"
            aria-label="Hostel block"
            className="h-9 w-full rounded border border-[#3f3f4d] bg-black px-3 text-xs text-white placeholder:text-[#7c7c8e]"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-semibold text-white">What is your room number?</span>
          <input
            type="text"
            required
            maxLength={20}
            value={roomNumber}
            onChange={(e) => setRoomNumber(e.target.value)}
            placeholder="e.g. 312"
            aria-label="Room number"
            className="h-9 w-full rounded border border-[#3f3f4d] bg-black px-3 text-xs text-white placeholder:text-[#7c7c8e]"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-semibold text-white">WhatsApp phone number</span>
          <input
            type="tel"
            required
            minLength={7}
            maxLength={20}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. +91 9876543210"
            aria-label="WhatsApp phone number"
            className="h-9 w-full rounded border border-[#3f3f4d] bg-black px-3 text-xs text-white placeholder:text-[#7c7c8e]"
          />
        </label>
      </div>

      <button
        type="submit"
        disabled={saving || !hostelBlock.trim() || !roomNumber.trim() || phone.trim().length < 7}
        className="vitsy-btn inline-flex h-9 cursor-pointer items-center rounded bg-[#4ca1fe] px-4 text-xs font-bold text-black hover:bg-[#6eb3ff] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Block & Room'}
      </button>
    </form>
  );
}
