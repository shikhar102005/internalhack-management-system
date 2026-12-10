import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock3, Navigation, UtensilsCrossed, X } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs } from '../components/DashboardPage.tsx';
import { CreditManagementPanel } from '../components/CreditManagementPanel.tsx';
import {
  apiRequest,
  getStoredSession,
  type MessMenuRecord,
  type MessRecord,
} from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const FIXED_MENU_OPTIONS = [
  { id: 'SPECIAL', label: 'Special Mess' },
  { id: 'VEG', label: 'Veg Mess' },
  { id: 'NON_VEG', label: 'Non-Veg Mess' },
] as const;
type FixedMenuCategory = typeof FIXED_MENU_OPTIONS[number]['id'];
const tabs = [
  { id: 'messes', label: 'Messes & queues' },
  { id: 'manage', label: 'Credit management' },
] as const;
type View = typeof tabs[number]['id'];

export function DiningPage() {
  const [view, setView] = useState<View>('messes');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [selectedMess, setSelectedMess] = useState<MessRecord | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<FixedMenuCategory | null>(null);
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [menuEntries, setMenuEntries] = useState<MessMenuRecord[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const navigate = useNavigate();

  const messesResource = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const messes = messesResource.data?.messes ?? [];
  const session = getStoredSession();

  async function loadMessMenu(messId: string, day: number) {
    setMenuLoading(true);
    try {
      const res = await apiRequest<{ menus: MessMenuRecord[] }>(
        `/api/v1/dining/messes/${messId}/menus?dayOfWeek=${day}`
      );
      setMenuEntries(res.menus);
    } catch {
      setMenuEntries([]);
    } finally {
      setMenuLoading(false);
    }
  }

  async function loadFixedMenu(category: FixedMenuCategory, day: number) {
    setMenuLoading(true);
    try {
      const res = await apiRequest<{ menus: MessMenuRecord[] }>(
        `/api/v1/dining/menus/${category}?dayOfWeek=${day}`
      );
      setMenuEntries(res.menus);
    } catch {
      setMenuEntries([]);
    } finally {
      setMenuLoading(false);
    }
  }

  function handleOpenPlace(mess: MessRecord) {
    const today = new Date().getDay();
    setSelectedCategory(null);
    setSelectedMess(mess);
    setSelectedDay(today);
    void loadMessMenu(mess.id, today);
  }

  function handleOpenFixedMenus(category: FixedMenuCategory = 'SPECIAL') {
    const today = new Date().getDay();
    setSelectedMess(null);
    setSelectedCategory(category);
    setSelectedDay(today);
    void loadFixedMenu(category, today);
  }

  function handleCloseMenuModal() {
    setSelectedMess(null);
    setSelectedCategory(null);
  }

  function handleTakeMeThere(mess: MessRecord) {
    const params = new URLSearchParams({ route: '1' });
    if (mess.mapPoiId) {
      params.set('poi', mess.mapPoiId);
    } else {
      params.set('q', mess.name);
    }
    navigate(`/dashboard/navigation?${params.toString()}`);
  }

  return (
    <DashboardPage
      title="Dining & Credits"
      icon={UtensilsCrossed}
      color="green"
      action={
        <button
          type="button"
          className="dash-button dash-primary"
          onClick={() => handleOpenFixedMenus('SPECIAL')}
        >
          View Menus
        </button>
      }
    >
      <DashboardTabs tabs={tabs} selected={view} onSelect={setView} label="Dining sections" />
      <div className="dash-panel">
        {feedback && (
          <p
            className={`dash-feedback${feedback.error ? ' dash-error' : ''}`}
            role={feedback.error ? 'alert' : 'status'}
          >
            {feedback.text}
          </p>
        )}

        {view === 'messes' && (
          <DashboardPages
            items={messes}
            label="Mess"
            desktopSize={4}
            limit={4}
            empty={
              messesResource.loading
                ? 'Loading messes…'
                : messesResource.failed
                  ? 'Mess data is unavailable.'
                  : 'No messes listed.'
            }
            renderItem={(mess) => (
              <article key={mess.id} className="dash-card">
                <div className="dash-row dash-between">
                  <h2>{mess.name}</h2>
                  <span className="dash-chip dash-chip-good">
                    ~{mess.queue.estimatedWaitMinutes} min
                  </span>
                </div>
                <p className="dash-meta">
                  {mess.block} · {mess.type} · {mess.queue.crowdLevel.toLowerCase()} crowd
                </p>
                <div className="dash-row">
                  <Clock3 aria-hidden="true" />
                  {Object.entries(mess.timings ?? {}).map(([meal, time]) => (
                    <span key={meal} className="dash-chip capitalize">
                      {meal} {time}
                    </span>
                  ))}
                </div>
                <div className="dash-row">
                  <button type="button" className="dash-button" onClick={() => handleOpenPlace(mess)}>
                    View menu
                  </button>
                  <button
                    type="button"
                    className="dash-button"
                    onClick={() => handleTakeMeThere(mess)}
                  >
                    <Navigation aria-hidden="true" /> Take me there
                  </button>
                </div>
              </article>
            )}
          />
        )}

        {view === 'manage' && (
          <CreditManagementPanel
            session={session}
            revision={revision}
            onUpdated={(text, isError) => {
              setFeedback({ text, error: isError });
              if (!isError) setRevision((v) => v + 1);
            }}
          />
        )}
      </div>

      {(selectedMess || selectedCategory) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mess-menu-title"
          onClick={handleCloseMenuModal}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#3d342b] bg-[#241f1a] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#3d342b] px-5 py-4">
              <div>
                <h2 id="mess-menu-title" className="text-lg font-bold text-[#f3ece3]">
                  {selectedMess
                    ? selectedMess.name
                    : FIXED_MENU_OPTIONS.find((opt) => opt.id === selectedCategory)?.label ?? 'Mess Menu'}
                </h2>
                <p className="mt-0.5 text-xs text-[#a69888]">
                  {selectedMess
                    ? `${selectedMess.block} · ${selectedMess.type} · ~${selectedMess.queue.estimatedWaitMinutes}m wait`
                    : 'Fixed day-wise mess menu'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseMenuModal}
                aria-label="Close menu"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-[#3d342b] text-[#c4b6a6] hover:bg-[#322b24] hover:text-[#f3ece3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedCategory && (
              <div className="flex flex-wrap gap-1.5 border-b border-[#3d342b] bg-[#1f1b17] px-5 py-2.5">
                {FIXED_MENU_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(opt.id);
                      void loadFixedMenu(opt.id, selectedDay);
                    }}
                    className={`cursor-pointer rounded px-3 py-1.5 text-xs font-semibold ${
                      selectedCategory === opt.id
                        ? 'bg-[#e3a857] text-[#1a1714]'
                        : 'bg-[#2a241e] text-[#c4b6a6] hover:bg-[#362e26]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 border-b border-[#3d342b] bg-[#1a1714] px-5 py-2.5">
              {DAY_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setSelectedDay(idx);
                    if (selectedCategory) {
                      void loadFixedMenu(selectedCategory, idx);
                    } else if (selectedMess) {
                      void loadMessMenu(selectedMess.id, idx);
                    }
                  }}
                  className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium ${
                    selectedDay === idx
                      ? 'bg-[#e3a857] text-[#1a1714]'
                      : 'bg-[#2a241e] text-[#c4b6a6] hover:bg-[#362e26]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs">
              {menuLoading ? (
                <p className="text-[#a69888]">Loading menu...</p>
              ) : menuEntries.length === 0 ? (
                <p className="text-[#a69888]">No menu items published for this day.</p>
              ) : (
                menuEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded border border-[#3d342b] bg-[#1a1714] p-3"
                  >
                    <h3 className="font-bold text-[#e3a857]">{entry.mealType}</h3>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[#f3ece3]">
                      {entry.items.map((dish, i) => (
                        <li key={i}>{dish}</li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#3d342b] px-5 py-3">
              <button
                type="button"
                onClick={handleCloseMenuModal}
                className="h-9 cursor-pointer rounded border border-[#3d342b] px-3 text-xs font-medium text-[#c4b6a6] hover:bg-[#322b24]"
              >
                Close
              </button>
              {selectedMess && (
                <button
                  type="button"
                  onClick={() => handleTakeMeThere(selectedMess)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded bg-[#e3a857] px-3.5 text-xs font-bold text-[#1a1714] hover:bg-[#eab870]"
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Take Me There</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardPage>
  );
}
