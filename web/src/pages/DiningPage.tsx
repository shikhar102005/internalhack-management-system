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
        <h1 className="text-2xl font-bold text-[#f3ece3]">Food, Queues &amp; Mess Credits</h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Live rolling queue estimates across campus messes and alert-based Mess Credit coordination.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-[#2f7b50] bg-[#1d3326] px-4 py-2.5 text-xs text-[#8fe2b0]">
          {notice}
        </div>
      )}

      {/* Mess Discovery Cards */}
      <section aria-label="Campus messes" className="grid gap-4 md:grid-cols-2">
        {loading ? (
          <div className="h-32 animate-pulse rounded-lg border border-[#3d342b] bg-[#241f1a]" />
        ) : (
          messes.map((mess) => (
            <article
              key={mess.id}
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <UtensilsCrossed className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
                    <h2 className="text-base font-bold text-[#f3ece3]">{mess.name}</h2>
                  </div>
                  <p className="mt-1 text-xs text-[#a69888]">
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
                    className="rounded border border-[#3d342b] bg-[#1a1714] px-2.5 py-1.5"
                  >
                    <span className="capitalize text-[#a69888]">{meal}: </span>
                    <span className="font-mono-tabular text-[#f3ece3]">{timing}</span>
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
          <h2 className="text-base font-bold text-[#f3ece3]">Open Mess Credit Listings</h2>
          {listings.length === 0 ? (
            <p className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs text-[#a69888]">
              No open mess credit listings right now.
            </p>
          ) : (
            listings.map((item) => (
              <div
                key={item.id}
                className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#f3ece3]">
                      {item.mess.name} — {item.mealType}
                    </h3>
                    <p className="text-xs text-[#a69888]">
                      Listed by {item.seller.fullName} · {item.creditsCount} credit(s) ·{' '}
                      {item._count.inquiries} message(s)
                    </p>
                  </div>
                  <StatusBadge label={`₹${item.askingPriceInr}`} tone="warn" />
                </div>

                {item.notes && <p className="text-xs text-[#c4b6a6]">{item.notes}</p>}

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
                      className="h-9 flex-1 rounded border border-[#3d342b] bg-[#1a1714] px-3 text-xs text-[#f3ece3] placeholder:text-[#a69888]"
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
                  <p className="text-[11px] text-[#a69888]">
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
            className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-5"
          >
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#f3ece3]">Post Unused Mess Credit</h2>
            </div>

            <div className="space-y-1">
              <label htmlFor="mc-mess" className="block text-xs text-[#c4b6a6]">
                Mess
              </label>
              <select
                id="mc-mess"
                value={newMessId}
                onChange={(e) => setNewMessId(e.target.value)}
                className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-2.5 text-xs text-[#f3ece3]"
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
                <label htmlFor="mc-meal" className="block text-xs text-[#c4b6a6]">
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
                  className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-2.5 text-xs text-[#f3ece3]"
                >
                  <option value="BREAKFAST">BREAKFAST</option>
                  <option value="LUNCH">LUNCH</option>
                  <option value="SNACKS">SNACKS</option>
                  <option value="DINNER">DINNER</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="mc-price" className="block text-xs text-[#c4b6a6]">
                  Asking Price (INR)
                </label>
                <input
                  id="mc-price"
                  type="number"
                  min={0}
                  max={1000}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-2.5 font-mono-tabular text-xs text-[#f3ece3]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="mc-notes" className="block text-xs text-[#c4b6a6]">
                Coordination Note
              </label>
              <input
                id="mc-notes"
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Available at MH gate before 7:30 PM"
                className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 text-xs text-[#f3ece3] placeholder:text-[#a69888]"
              />
            </div>

            <button
              type="submit"
              disabled={!session || !newMessId}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-[#f3ece3] text-xs font-bold text-[#1a1714] hover:bg-[#e4d8c8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {session ? 'Publish Listing' : 'Sign in to Publish'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
