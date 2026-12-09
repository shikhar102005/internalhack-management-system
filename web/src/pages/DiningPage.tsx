import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock3, Navigation, UtensilsCrossed, X } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import {
  apiRequest,
  getStoredSession,
  type MessCreditListingRecord,
  type MessMenuRecord,
  type MessRecord,
} from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const tabs = [{ id: 'messes', label: 'Messes & queues' }, { id: 'credits', label: 'Mess credits' }] as const;
type View = typeof tabs[number]['id'] | 'publish';
const listingsPath = '/api/v1/dining/mess-credits/listings';

export function DiningPage() {
  const [view, setView] = useState<View>('messes');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [pending, setPending] = useState('');
  const [inquiry, setInquiry] = useState('');
  const [selectedMess, setSelectedMess] = useState<MessRecord | null>(null);
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [menuEntries, setMenuEntries] = useState<MessMenuRecord[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const navigate = useNavigate();
  const messes = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const listings = useDashboardResource<{ listings: MessCreditListingRecord[] }>(listingsPath + '?status=OPEN', revision);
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

  function handleOpenPlace(mess: MessRecord) {
    const today = new Date().getDay();
    setSelectedMess(mess);
    setSelectedDay(today);
    void loadMessMenu(mess.id, today);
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

  async function createListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPending('publish');
    setFeedback(undefined);
    try {
      await apiRequest(listingsPath, { method: 'POST', body: JSON.stringify({
        messId: fields.get('mess'), mealType: fields.get('meal'),
        validDate: new Date(Date.now() + 86_400_000).toISOString(), creditsCount: 1,
        askingPriceInr: Number(fields.get('price')), notes: String(fields.get('notes') ?? '').trim() || undefined,
      }) });
      setFeedback({ text: 'Mess credit listing published.' });
      setRevision((value) => value + 1);
      setView('credits');
    } catch (error) {
      setFeedback({ text: dashboardError(error, 'Could not publish the listing.'), error: true });
    } finally {
      setPending('');
    }
  }

  async function sendInquiry(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const message = String(new FormData(event.currentTarget).get('message') ?? '').trim();
    if (!message) return;
    setPending(id);
    setFeedback(undefined);
    try {
      await apiRequest(`${listingsPath}/${id}/inquire`, { method: 'POST', body: JSON.stringify({ message }) });
      setInquiry('');
      setFeedback({ text: 'Message sent to the seller.' });
      setRevision((value) => value + 1);
    } catch (error) {
      setFeedback({ text: dashboardError(error, 'Could not send your message.'), error: true });
    } finally {
      setPending('');
    }
  }

  return (
    <DashboardPage title="Dining & Credits" icon={UtensilsCrossed} color="green">
      {view !== 'publish' && <DashboardTabs tabs={tabs} selected={view} onSelect={setView} label="Dining sections" />}
      <div className="dash-panel">
        {feedback && <p className={`dash-feedback${feedback.error ? ' dash-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        {view === 'messes' && <DashboardPages items={messes.data?.messes ?? []} label="Mess" limit={2}
          empty={messes.loading ? 'Loading messes…' : messes.failed ? 'Mess data is unavailable.' : 'No messes listed.'}
          renderItem={(mess) => <article key={mess.id} className="dash-card">
            <div className="dash-row dash-between"><h2>{mess.name}</h2><span className="dash-chip dash-chip-good">~{mess.queue.estimatedWaitMinutes} min</span></div>
            <p className="dash-meta">{mess.block} · {mess.type} · {mess.queue.crowdLevel.toLowerCase()} crowd</p>
            <div className="dash-row"><Clock3 aria-hidden="true" />
              {Object.entries(mess.timings ?? {}).map(([meal, time]) => <span key={meal} className="dash-chip capitalize">{meal} {time}</span>)}
            </div>
            <div className="dash-row">
              <button type="button" className="dash-button" onClick={() => handleOpenPlace(mess)}>View menu</button>
              <button type="button" className="dash-button" onClick={() => handleTakeMeThere(mess)}>
                <Navigation aria-hidden="true" /> Take me there
              </button>
            </div>
          </article>} />}
        {view === 'credits' && <>
          <div className="dash-row dash-between">
            {session ? <button type="button" className="dash-button" onClick={() => setView('publish')}>Post a mess credit</button> :
              <Link className="dash-button" to="/login">Sign in to post a credit</Link>}
          </div>
          <DashboardPages items={listings.data?.listings ?? []} label="Mess credit" limit={2}
            empty={listings.loading ? 'Loading credits…' : listings.failed ? 'Mess credits are unavailable.' : 'No open credit listings.'}
            renderItem={(item) => <article key={item.id} className="dash-card">
              <div className="dash-row dash-between"><h2>{item.mess.name} · {item.mealType.toLowerCase()}</h2><strong className="dash-money">₹{item.askingPriceInr}</strong></div>
              <p className="dash-meta">{item.seller.fullName} · {item.creditsCount} {item.creditsCount === 1 ? 'credit' : 'credits'} · {item._count.inquiries} inquiries</p>
              {item.notes && <p>{item.notes}</p>}
              {session && session.user.id !== item.seller.id && (inquiry === item.id ? (
                <form className="dash-form" onSubmit={(event) => void sendInquiry(event, item.id)}>
                  <label>Message <input name="message" required maxLength={500} /></label>
                  <div className="dash-row"><button className="dash-button dash-primary" disabled={Boolean(pending)}>Send</button>
                    <button className="dash-button" type="button" onClick={() => setInquiry('')}>Cancel</button></div>
                </form>
              ) : <button className="dash-button" type="button" onClick={() => setInquiry(item.id)}>Message seller</button>)}
            </article>} />
        </>}
        {view === 'publish' && <form className="dash-form dash-card" onSubmit={(event) => void createListing(event)}>
          <h2>Post unused mess credit</h2>
          <div className="dash-form-fields">
            <label>Mess <select name="mess" required>{messes.data?.messes.map((mess) => <option key={mess.id} value={mess.id}>{mess.name}</option>)}</select></label>
            <label>Meal <select name="meal" defaultValue="DINNER"><option>BREAKFAST</option><option>LUNCH</option><option>SNACKS</option><option>DINNER</option></select></label>
            <label>Asking price (₹) <input name="price" type="number" min={0} max={1000} defaultValue={75} required /></label>
            <label>Coordination note <input name="notes" /></label>
          </div>
          <div className="dash-row"><button className="dash-button dash-primary" disabled={!session || !messes.data?.messes.length || Boolean(pending)}>Publish listing</button>
            <button className="dash-button" type="button" onClick={() => setView('credits')}>Cancel</button></div>
        </form>}
      </div>

      {selectedMess && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mess-menu-title"
          onClick={() => setSelectedMess(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#3d342b] bg-[#241f1a] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#3d342b] px-5 py-4">
              <div>
                <h2 id="mess-menu-title" className="text-lg font-bold text-[#f3ece3]">
                  {selectedMess.name}
                </h2>
                <p className="mt-0.5 text-xs text-[#a69888]">
                  {selectedMess.block} · {selectedMess.type} · ~{selectedMess.queue.estimatedWaitMinutes}m wait
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMess(null)}
                aria-label="Close menu"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-[#3d342b] text-[#c4b6a6] hover:bg-[#322b24] hover:text-[#f3ece3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 border-b border-[#3d342b] bg-[#1a1714] px-5 py-2.5">
              {DAY_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setSelectedDay(idx);
                    void loadMessMenu(selectedMess.id, idx);
                  }}
                  className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    selectedDay === idx
                      ? 'bg-[#d9772c] text-[#1a1714] font-bold'
                      : 'bg-[#241f1a] text-[#c4b6a6] hover:bg-[#322b24]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {menuLoading ? (
                <div className="space-y-2">
                  <div className="h-16 animate-pulse rounded border border-[#3d342b] bg-[#1a1714]" />
                  <div className="h-16 animate-pulse rounded border border-[#3d342b] bg-[#1a1714]" />
                </div>
              ) : menuEntries.length === 0 ? (
                <p className="text-xs text-[#a69888]">No menu items available for this day.</p>
              ) : (
                menuEntries.map((entry) => (
                  <div key={entry.id} className="rounded border border-[#3d342b] bg-[#1a1714] p-3.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#d9772c]">
                      {entry.mealType}
                    </h3>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {(Array.isArray(entry.items) ? entry.items : []).map((item) => (
                        <li
                          key={item}
                          className="rounded border border-[#3d342b] bg-[#241f1a] px-2.5 py-1 text-xs text-[#f3ece3]"
                        >
                          {String(item)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-[#3d342b] bg-[#1a1714] px-5 py-3.5">
              <button
                type="button"
                onClick={() => handleTakeMeThere(selectedMess)}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded bg-[#d9772c] px-4 text-sm font-bold text-[#1a1714] transition-colors hover:bg-[#e5883e]"
              >
                <Navigation className="h-4 w-4" aria-hidden="true" />
                <span>Take me there</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardPage>
  );
}
