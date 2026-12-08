import { useEffect, useState } from 'react';
import { BookOpen, Clock, RefreshCw, Users } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type SharedNoteRecord,
  type StudyGroupRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

interface FreeSlotRecommendation {
  dayOfWeek: number;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  suggestedStudyGroups: StudyGroupRecord[];
  suggestedFacilities: Array<{ id: string; name: string; locationText: string }>;
}

export function AcademicsPage() {
  const [notes, setNotes] = useState<SharedNoteRecord[]>([]);
  const [groups, setGroups] = useState<StudyGroupRecord[]>([]);
  const [freeSlots, setFreeSlots] = useState<FreeSlotRecommendation[]>([]);
  const [courseFilter, setCourseFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const session = getStoredSession();

  async function loadAcademics(filterCode = '') {
    setLoading(true);
    setError('');
    try {
      const qs = filterCode ? `?courseCode=${encodeURIComponent(filterCode.trim())}` : '';
      const [n, g] = await Promise.all([
        apiRequest<{ notes: SharedNoteRecord[] }>(`/api/v1/academics/notes${qs}`),
        apiRequest<{ groups: StudyGroupRecord[] }>(`/api/v1/academics/study-groups${qs}`),
      ]);
      setNotes(n.notes);
      setGroups(g.groups);

      if (session) {
        const fs = await apiRequest<{ freeSlots: FreeSlotRecommendation[] }>(
          '/api/v1/academics/timetable/free-slots?dayOfWeek=1'
        );
        setFreeSlots(fs.freeSlots);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load academic records');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ notes: SharedNoteRecord[] }>('/api/v1/academics/notes'),
      apiRequest<{ groups: StudyGroupRecord[] }>('/api/v1/academics/study-groups'),
    ])
      .then(async ([n, g]) => {
        if (!active) return;
        setNotes(n.notes);
        setGroups(g.groups);
        if (getStoredSession()) {
          const fs = await apiRequest<{ freeSlots: FreeSlotRecommendation[] }>(
            '/api/v1/academics/timetable/free-slots?dayOfWeek=1'
          );
          if (active) setFreeSlots(fs.freeSlots);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load academic records');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleDemoVtopSync() {
    setNotice('');
    setError('');
    try {
      const res = await apiRequest<{ coursesImported: number; slotsImported: number }>(
        '/api/v1/integration/vtop/import',
        {
          method: 'POST',
          body: JSON.stringify({ mode: 'DEMO' }),
        }
      );
      setNotice(
        `Synced ${res.coursesImported} courses and ${res.slotsImported} timetable slots from VTOP.`
      );
      await loadAcademics(courseFilter);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to sync VTOP timetable');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-white">
            Academics, Notes &amp; Free-Slot Detector
          </h1>
          <p className="mt-1 text-sm text-[#d4d4dc]">
            Multi-faculty shared notes, course study squads, and Monday–Friday timetable gap analysis.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadAcademics(courseFilter);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            placeholder="Course code (e.g., BCSE302L)"
            aria-label="Filter by course code"
            className="h-9 w-48 rounded border border-[#272730] bg-[#0c0c0f] px-3 font-mono-tabular text-xs text-white placeholder:text-[#9e9eae]"
          />
          <button
            type="submit"
            className="h-9 cursor-pointer rounded bg-[#2b6be0] px-3.5 text-xs font-semibold text-white hover:bg-[#2258bf]"
          >
            Filter
          </button>
        </form>
      </div>

      {error && (
        <div role="alert" className="rounded border vitsy-slide-down border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border vitsy-slide-down border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      {/* Free Slot Detector */}
      <section className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#272730] pb-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Timetable Free-Slot Detector</h2>
          </div>
          {session && (
            <button
              type="button"
              onClick={() => void handleDemoVtopSync()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded border border-[#3f3f4d] bg-black px-3 text-xs font-medium text-white hover:bg-[#16161c]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sync VTOP Demo Snapshot</span>
            </button>
          )}
        </div>

        {!session ? (
          <p className="mt-3 text-xs text-[#d4d4dc]">
            Sign in under Alerts &amp; Account to import your VTOP timetable and detect open study windows.
          </p>
        ) : freeSlots.length === 0 ? (
          <p className="mt-3 text-xs text-[#d4d4dc]">
            No gaps found for Monday yet—click &ldquo;Sync VTOP Demo Snapshot&rdquo; to load sample slots.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {freeSlots.map((slot) => (
              <div
                key={`${slot.dayOfWeek}-${slot.startLabel}`}
                className="rounded border border-[#272730] bg-black p-3.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular font-bold text-white">
                    {slot.startLabel} – {slot.endLabel}
                  </span>
                  <StatusBadge label={`${slot.durationMinutes} min free`} tone="good" />
                </div>
                {slot.suggestedStudyGroups.length > 0 && (
                  <p className="mt-2 text-[#d4d4dc]">
                    Matching study group: {slot.suggestedStudyGroups[0]?.name}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Multi-Faculty Shared Notes</h2>
          </div>
          {loading ? (
            <div className="h-24 animate-pulse vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f]" />
          ) : (
            notes.map((note) => (
              <article
                key={note.id}
                className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono-tabular text-[#fdd633]">{note.course.code}</span>
                    <h3 className="mt-1 text-sm font-bold text-white">{note.title}</h3>
                    <p className="mt-1 text-[#9e9eae]">
                      Faculty: {note.facultyName} · Uploaded by {note.uploader.fullName}
                    </p>
                  </div>
                  <StatusBadge label={`${note.upvoteCount} upvotes`} tone="neutral" />
                </div>
              </article>
            ))
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Course Study Groups</h2>
          </div>
          {loading ? (
            <div className="h-24 animate-pulse vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f]" />
          ) : (
            groups.map((grp) => (
              <article
                key={grp.id}
                className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono-tabular text-[#4ca1fe]">{grp.course.code}</span>
                    <h3 className="mt-1 text-sm font-bold text-white">{grp.name}</h3>
                  </div>
                  <StatusBadge
                    label={`${grp._count.members}/${grp.maxMembers} members`}
                    tone="accent"
                  />
                </div>
                <p className="mt-2 text-[#d4d4dc]">{grp.description}</p>
                {grp.location && <p className="mt-1.5 text-[#9e9eae]">Venue: {grp.location}</p>}
              </article>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
