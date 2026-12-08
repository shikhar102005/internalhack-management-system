import { useEffect, useState } from 'react';
import { MessageSquare, Plus, UtensilsCrossed } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type MessCreditListingRecord,
  type MessRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function DiningPage() {
  const [messes, setMesses] = useState<MessRecord[]>([]);
  const [listings, setListings] = useState<MessCreditListingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inquiryText, setInquiryText] = useState<Record<string, string>>({});
  const [newMessId, setNewMessId] = useState('');
  const [newPrice, setNewPrice] = useState('75');
  const [newMealType, setNewMealType] = useState<'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER'>(
    'DINNER'
  );
  const [newNotes, setNewNotes] = useState('');
  const session = getStoredSession();

  async function refreshDining() {
    const [m, l] = await Promise.all([
      apiRequest<{ messes: MessRecord[] }>('/api/v1/dining/messes'),
      apiRequest<{ listings: MessCreditListingRecord[] }>(
        '/api/v1/dining/mess-credits/listings?status=OPEN'
      ),
    ]);
    setMesses(m.messes);
    setListings(l.listings);
    if (m.messes[0] && !newMessId) {
      setNewMessId(m.messes[0].id);
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ messes: MessRecord[] }>('/api/v1/dining/messes'),
      apiRequest<{ listings: MessCreditListingRecord[] }>(
        '/api/v1/dining/mess-credits/listings?status=OPEN'
      ),
    ])
      .then(([m, l]) => {
        if (!active) return;
        setMesses(m.messes);
        setListings(l.listings);
        if (m.messes[0]) {
          setNewMessId((prev) => prev || m.messes[0]!.id);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dining data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateListing(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiRequest('/api/v1/dining/mess-credits/listings', {
        method: 'POST',
        body: JSON.stringify({
          messId: newMessId,
          mealType: newMealType,
          validDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          creditsCount: 1,
          askingPriceInr: Number(newPrice) || 75,
          notes: newNotes.trim() || undefined,
        }),
      });
      setNewNotes('');
      setNotice('Mess credit listing published. Watching students receive Tier 1 alerts.');
      await refreshDining();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to post mess credit listing');
    }
  }

  async function handleInquire(listingId: string) {
    const msg = inquiryText[listingId]?.trim();
    if (!msg) return;
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/dining/mess-credits/listings/${listingId}/inquire`, {
        method: 'POST',
        body: JSON.stringify({ message: msg }),
      });
      setInquiryText((prev) => ({ ...prev, [listingId]: '' }));
      setNotice('Coordination message sent. Counterparty notified immediately.');
      await refreshDining();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send inquiry');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl text-white">Food, Queues &amp; Mess Credits</h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Live rolling queue estimates across campus messes and alert-based Mess Credit coordination.
        </p>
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

      {/* Mess Discovery Cards */}
      <section aria-label="Campus messes" className="grid gap-4 md:grid-cols-2">
        {loading ? (
          <div className="h-32 animate-pulse vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f]" />
        ) : (
          messes.map((mess) => (
            <article
              key={mess.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <UtensilsCrossed className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
                    <h2 className="font-anton text-lg tracking-wide text-white">{mess.name}</h2>
                  </div>
                  <p className="mt-1 text-xs text-[#9e9eae]">
                    {mess.block} · {mess.type}
                  </p>
                </div>
                <StatusBadge
                  label={`${mess.queue.crowdLevel} · ~${mess.queue.estimatedWaitMinutes}m`}
                  tone={
                    mess.queue.crowdLevel === 'LOW'
                      ? 'good'
                      : mess.queue.crowdLevel === 'MEDIUM'
                        ? 'warn'
                        : 'danger'
                  }
                />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                {Object.entries(mess.timings ?? {}).map(([meal, timing]) => (
                  <div
                    key={meal}
                    className="rounded border border-[#272730] bg-black px-2.5 py-1.5"
                  >
                    <span className="capitalize text-[#9e9eae]">{meal}: </span>
                    <span className="font-mono-tabular text-white">{timing}</span>
                  </div>
                ))}
              </div>
            </article>
          ))
        )}
      </section>

      {/* Mess Credit Marketplace + Create Listing */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-7">
          <h2 className="font-anton text-lg tracking-wide text-white">Open Mess Credit Listings</h2>
          {listings.length === 0 ? (
            <p className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs text-[#9e9eae]">
              No open mess credit listings right now.
            </p>
          ) : (
            listings.map((item) => (
              <div
                key={item.id}
                className="space-y-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      {item.mess.name} — {item.mealType}
                    </h3>
                    <p className="text-xs text-[#9e9eae]">
                      Listed by {item.seller.fullName} · {item.creditsCount} credit(s) ·{' '}
                      {item._count.inquiries} message(s)
                    </p>
                  </div>
                  <StatusBadge label={`₹${item.askingPriceInr}`} tone="warn" />
                </div>

                {item.notes && <p className="text-xs text-[#d4d4dc]">{item.notes}</p>}

                {session ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inquiryText[item.id] ?? ''}
                      onChange={(e) =>
                        setInquiryText((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="Coordinate meetup (e.g., MH gate at 7:15 PM)"
                      aria-label={`Message seller for ${item.mess.name}`}
                      className="h-9 flex-1 rounded border border-[#272730] bg-black px-3 text-xs text-white placeholder:text-[#9e9eae]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleInquire(item.id)}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded bg-[#2b6be0] px-3 text-xs font-semibold text-white hover:bg-[#2258bf]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Message</span>
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#9e9eae]">
                    Sign in under Alerts &amp; Account to message the seller.
                  </p>
                )}
              </div>
            ))
          )}
        </section>

        <section className="lg:col-span-5">
          <form
            onSubmit={handleCreateListing}
            className="space-y-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          >
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-white">Post Unused Mess Credit</h2>
            </div>

            <div className="space-y-1">
              <label htmlFor="mc-mess" className="block text-xs text-[#d4d4dc]">
                Mess
              </label>
              <select
                id="mc-mess"
                value={newMessId}
                onChange={(e) => setNewMessId(e.target.value)}
                className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
              >
                {messes.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mc-meal" className="block text-xs text-[#d4d4dc]">
                  Meal
                </label>
                <select
                  id="mc-meal"
                  value={newMealType}
                  onChange={(e) =>
                    setNewMealType(
                      e.target.value as 'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER'
                    )
                  }
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
                >
                  <option value="BREAKFAST">BREAKFAST</option>
                  <option value="LUNCH">LUNCH</option>
                  <option value="SNACKS">SNACKS</option>
                  <option value="DINNER">DINNER</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="mc-price" className="block text-xs text-[#d4d4dc]">
                  Asking Price (INR)
                </label>
                <input
                  id="mc-price"
                  type="number"
                  min={0}
                  max={1000}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 font-mono-tabular text-xs text-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="mc-notes" className="block text-xs text-[#d4d4dc]">
                Coordination Note
              </label>
              <input
                id="mc-notes"
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Available at MH gate before 7:30 PM"
                className="h-9 w-full rounded border border-[#272730] bg-black px-3 text-xs text-white placeholder:text-[#9e9eae]"
              />
            </div>

            <button
              type="submit"
              disabled={!session || !newMessId}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-white text-xs font-bold text-black hover:bg-[#e8e8ee] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {session ? 'Publish Listing' : 'Sign in to Publish'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
