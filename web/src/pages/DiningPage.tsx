import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Coins, Copy, Navigation, Plus, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  saveStoredSession,
  type MessCreditBalanceRecord,
  type MessCreditListingRecord,
  type MessCreditTransactionRecord,
  type MessMenuRecord,
  type MessRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function DiningPage() {
  const [messes, setMesses] = useState<MessRecord[]>([]);
  const [listings, setListings] = useState<MessCreditListingRecord[]>([]);
  const [balances, setBalances] = useState<MessCreditBalanceRecord[]>([]);
  const [transactions, setTransactions] = useState<MessCreditTransactionRecord[]>([]);
  const [selectedPaidMessFilter, setSelectedPaidMessFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyListingId, setBusyListingId] = useState<string | null>(null);
  const [connectedTx, setConnectedTx] = useState<MessCreditTransactionRecord | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [sellError, setSellError] = useState('');
  const [newMessId, setNewMessId] = useState('');
  const [newCreditsCount, setNewCreditsCount] = useState('100');
  const [newPrice, setNewPrice] = useState('75');
  const [sellerPhone, setSellerPhone] = useState(() => getStoredSession()?.user.phone ?? '');
  const [newMealType, setNewMealType] = useState<'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER'>(
    'DINNER'
  );
  const [selectedMess, setSelectedMess] = useState<MessRecord | null>(null);
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [menuEntries, setMenuEntries] = useState<MessMenuRecord[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const navigate = useNavigate();
  const session = getStoredSession();
  const paidMesses = messes.filter((m) => m.type === 'PAID');
  const visibleListings = listings.filter((item) => {
    if (item.mess.type !== 'PAID') return false;
    if (selectedPaidMessFilter !== 'ALL' && item.mess.id !== selectedPaidMessFilter) return false;
    return true;
  });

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

  async function refreshDining() {
    const [m, l] = await Promise.all([
      apiRequest<{ messes: MessRecord[] }>('/api/v1/dining/messes'),
      apiRequest<{ listings: MessCreditListingRecord[] }>(
        '/api/v1/dining/mess-credits/listings?status=OPEN'
      ),
    ]);
    setMesses(m.messes);
    setListings(l.listings);
    const firstPaid = m.messes.find((mess) => mess.type === 'PAID');
    if (firstPaid && !newMessId) {
      setNewMessId(firstPaid.id);
    }
    if (getStoredSession()) {
      const [balRes, txRes] = await Promise.all([
        apiRequest<{ balances: MessCreditBalanceRecord[] }>('/api/v1/dining/mess-credits/balances').catch(
          () => ({ balances: [] })
        ),
        apiRequest<{ transactions: MessCreditTransactionRecord[] }>(
          '/api/v1/dining/mess-credits/transactions'
        ).catch(() => ({ transactions: [] })),
      ]);
      setBalances(balRes.balances);
      setTransactions(txRes.transactions);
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
        const firstPaid = m.messes.find((mess) => mess.type === 'PAID');
        if (firstPaid) {
          setNewMessId((prev) => prev || firstPaid.id);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dining data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (getStoredSession()) {
      Promise.all([
        apiRequest<{ balances: MessCreditBalanceRecord[] }>('/api/v1/dining/mess-credits/balances').catch(
          () => ({ balances: [] })
        ),
        apiRequest<{ transactions: MessCreditTransactionRecord[] }>(
          '/api/v1/dining/mess-credits/transactions'
        ).catch(() => ({ transactions: [] })),
      ]).then(([balRes, txRes]) => {
        if (!active) return;
        setBalances(balRes.balances);
        setTransactions(txRes.transactions);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateListing(e: React.FormEvent) {
    e.preventDefault();
    if (posting) return;
    setNotice('');
    setError('');
    setSellError('');
    const parsedCredits = Number(newCreditsCount);
    if (!Number.isInteger(parsedCredits) || parsedCredits < 100 || parsedCredits > 9000) {
      const msg = 'MRP credits must be at least 100 (and within monthly limit).';
      setSellError(msg);
      setError(msg);
      return;
    }
    setPosting(true);
    try {
      const currentSession = getStoredSession();
      const trimmedPhone = sellerPhone.trim();
      if (currentSession && trimmedPhone && trimmedPhone !== (currentSession.user.phone ?? '')) {
        await apiRequest('/api/v1/auth/me', {
          method: 'PATCH',
          body: JSON.stringify({ phone: trimmedPhone }),
        });
        saveStoredSession({
          ...currentSession,
          user: { ...currentSession.user, phone: trimmedPhone },
        });
      }
      await apiRequest('/api/v1/dining/mess-credits/listings', {
        method: 'POST',
        body: JSON.stringify({
          messId: newMessId,
          mealType: newMealType,
          validDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          creditsCount: parsedCredits,
          askingPriceInr: Number(newPrice) || 75,
        }),
      });
      setNewCreditsCount('100');
      setNotice('MRP credit sell request published for your Paid Mess.');
      await refreshDining();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to post MRP credit listing';
      setSellError(msg);
      setError(msg);
    } finally {
      setPosting(false);
    }
  }

  async function handleBuyListing(listing: MessCreditListingRecord) {
    if (!session || busyListingId) return;
    setBusyListingId(listing.id);
    setNotice('');
    setError('');
    try {
      const res = await apiRequest<{ transaction: MessCreditTransactionRecord }>(
        `/api/v1/dining/mess-credits/listings/${listing.id}/buy`,
        { method: 'POST' }
      );
      setConnectedTx(res.transaction);
      setNotice(
        `Requested ${listing.creditsCount} MRP credit(s) from ${listing.seller.fullName} for ${listing.mess.name} (₹${listing.askingPriceInr}).`
      );
      await refreshDining();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to buy MRP credits');
    } finally {
      setBusyListingId(null);
    }
  }

  async function handleCopySellerPhone(phone: string) {
    try {
      await navigator.clipboard?.writeText(phone);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts
    }
    setCopiedPhone(phone);
    setNotice('Seller phone number copied to clipboard.');
  }

  async function handleCancelListing(listingId: string) {
    if (!session || busyListingId) return;
    setBusyListingId(listingId);
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/dining/mess-credits/listings/${listingId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'CANCELLED' }),
      });
      setNotice('MRP credit listing cancelled.');
      await refreshDining();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to cancel listing');
    } finally {
      setBusyListingId(null);
    }
  }

  async function handleTransactionAction(txId: string, action: 'complete' | 'cancel') {
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/v1/dining/mess-credits/transactions/${txId}/${action}`, {
        method: 'POST',
      });
      setNotice(
        action === 'complete'
          ? 'MRP credit transfer completed.'
          : 'MRP credit transaction cancelled and listing reopened.'
      );
      await refreshDining();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Failed to ${action} transaction`);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl text-white">Food, Queues &amp; MRP Credits</h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Live rolling queue estimates across campus messes and Paid Mess MRP Credit marketplace.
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
onClick={() => handleOpenPlace(mess)}
onKeyDown={(e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    handleOpenPlace(mess);
  }
}}
role="button"
tabIndex={0}
className="vitsy-card cursor-pointer rounded-lg border border-[#272730] bg-[#0c0c0f] p-5 transition-colors hover:border-[#d9772c]/70"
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
              <p className="mt-3 text-[11px] font-medium text-[#d9772c]">
                Click to view menu &amp; directions →
              </p>
            </article>
          ))
        )}
      </section>

      {/* Paid Mess MRP Credit Marketplace + Sell Request */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-7">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
              <h2 className="font-anton text-lg tracking-wide text-white">Credits Available</h2>
            </div>
            <p className="text-xs text-[#9e9eae]">
              MRP credits are only usable in Paid Messes across blocks. Pick which paid mess you
              want below to see who is selling credits and at what price.
            </p>
          </div>

          {session && balances.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {balances.map((bal) => (
                <div
                  key={bal.messId}
                  className="flex items-center justify-between rounded border border-[#272730] bg-[#0c0c0f] px-3 py-2 text-xs"
                >
                  <span className="text-[#d4d4dc]">
                    {bal.messName ?? bal.mess?.name ?? bal.messCode ?? 'Paid Mess'}
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#55d89a]">
                    {bal.remainingCredits} MRP credits
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-white">Which paid mess do you want?</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter credits by paid mess">
              <button
                type="button"
                onClick={() => setSelectedPaidMessFilter('ALL')}
                className={`h-8 cursor-pointer rounded border px-3 text-xs font-semibold transition-colors ${
                  selectedPaidMessFilter === 'ALL'
                    ? 'border-[#fdd633] bg-[#fdd633] text-black'
                    : 'border-[#272730] bg-[#0c0c0f] text-[#d4d4dc] hover:border-[#3f3f4d]'
                }`}
              >
                All Paid Messes
              </button>
              {paidMesses.map((mess) => (
                <button
                  key={mess.id}
                  type="button"
                  onClick={() => setSelectedPaidMessFilter(mess.id)}
                  className={`h-8 cursor-pointer rounded border px-3 text-xs font-semibold transition-colors ${
                    selectedPaidMessFilter === mess.id
                      ? 'border-[#fdd633] bg-[#fdd633] text-black'
                      : 'border-[#272730] bg-[#0c0c0f] text-[#d4d4dc] hover:border-[#3f3f4d]'
                  }`}
                >
                  {mess.name}
                </button>
              ))}
            </div>
          </div>

          {connectedTx && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#55d89a]/60 bg-[#0b2619] px-4 py-3 text-xs">
              <div>
                <p className="font-semibold text-[#67f5ae]">
                  Connect with {connectedTx.seller.fullName} ({connectedTx.mess.name})
                </p>
                <p className="text-[#d4d4dc]">
                  {connectedTx.seller.phone
                    ? 'Click Get Connected to copy the seller’s phone number.'
                    : 'Seller has not saved a phone number yet.'}
                </p>
              </div>
              {connectedTx.seller.phone && (
                <button
                  type="button"
                  onClick={() => void handleCopySellerPhone(connectedTx.seller.phone!)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded bg-[#55d89a] px-3 text-xs font-bold text-black hover:bg-[#67f5ae]"
                >
                  {copiedPhone === connectedTx.seller.phone ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {copiedPhone === connectedTx.seller.phone ? 'Copied' : 'Get Connected'}
                  </span>
                </button>
              )}
            </div>
          )}

          {visibleListings.length === 0 ? (
            <p className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs text-[#9e9eae]">
              No MRP credits are currently listed for this paid mess.
            </p>
          ) : (
            visibleListings.map((item) => {
              const isOwnListing = session?.user.id === item.seller.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4"
                >
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-white">
                      {item.mess.name} ({item.mess.block})
                    </h3>
                    <p className="text-xs text-[#d4d4dc]">
                      Seller: <span className="font-semibold text-white">{item.seller.fullName}</span>{' '}
                      · <span className="font-mono-tabular text-[#55d89a]">{item.creditsCount} MRP credit(s)</span>{' '}
                      · {item.mealType}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <StatusBadge label={`₹${item.askingPriceInr}`} tone="warn" />
                    {!session ? (
                      <span className="text-[11px] text-[#9e9eae]">Sign in to buy</span>
                    ) : isOwnListing ? (
                      <button
                        type="button"
                        disabled={busyListingId === item.id}
                        onClick={() => void handleCancelListing(item.id)}
                        className="inline-flex h-8 cursor-pointer items-center rounded border border-[#ff4d5a]/60 px-3 text-xs font-semibold text-[#ff9aa2] hover:bg-[#2a0c10] disabled:opacity-50"
                      >
                        Cancel Listing
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyListingId === item.id}
                        onClick={() => void handleBuyListing(item)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded bg-[#55d89a] px-3 text-xs font-bold text-black hover:bg-[#67f5ae] disabled:opacity-50"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Buy Credits</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {session && transactions.length > 0 && (
            <div className="space-y-2 rounded-lg border border-[#272730] bg-[#0c0c0f] p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#9e9eae]">
                Your MRP Credit Requests
              </h3>
              <div className="space-y-2">
                {transactions.slice(0, 5).map((tx) => (
                  <div
                    key={tx.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272730]/60 pb-2 text-xs last:border-b-0 last:pb-0"
                  >
                    <div>
                      <span className="font-semibold text-white">{tx.mess.name}</span>
                      <span className="ml-2 text-[#d4d4dc]">
                        {tx.creditsCount} MRP credit(s) · ₹{tx.amountInr}
                      </span>
                      <p className="text-[11px] text-[#9e9eae]">
                        Seller: {tx.seller.fullName} → Buyer: {tx.buyer.fullName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {tx.status === 'PENDING' && tx.buyer.id === session.user.id && tx.seller.phone && (
                        <button
                          type="button"
                          onClick={() => void handleCopySellerPhone(tx.seller.phone!)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded bg-[#4ca1fe] px-2.5 text-[11px] font-bold text-black hover:bg-[#6eb3ff]"
                        >
                          {copiedPhone === tx.seller.phone ? (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>
                            {copiedPhone === tx.seller.phone ? 'Copied' : 'Get Connected'}
                          </span>
                        </button>
                      )}
                      <StatusBadge
                        label={tx.status}
                        tone={tx.status === 'COMPLETED' ? 'good' : tx.status === 'CANCELLED' ? 'danger' : 'warn'}
                      />
                      {tx.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleTransactionAction(tx.id, 'complete')}
                            className="h-7 cursor-pointer rounded bg-[#55d89a] px-2.5 text-[11px] font-bold text-black hover:bg-[#67f5ae]"
                          >
                            Complete
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTransactionAction(tx.id, 'cancel')}
                            className="h-7 cursor-pointer rounded border border-[#3f3f4d] px-2.5 text-[11px] text-[#ff9aa2] hover:bg-[#2a0c10]"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="lg:col-span-5">
          <form
            onSubmit={handleCreateListing}
            className="space-y-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          >
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-white">Sell Paid Mess MRP Credits</h2>
            </div>
            <p className="text-[11px] text-[#9e9eae]">
              Only available for Paid Messes. Choose your paid mess, how many credits to sell, and
              your MRP price.
            </p>

            <div className="space-y-1">
              <label htmlFor="mc-mess" className="block text-xs text-[#d4d4dc]">
                Paid Mess
              </label>
              <select
                id="mc-mess"
                value={newMessId}
                onChange={(e) => setNewMessId(e.target.value)}
                className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
              >
                {paidMesses.length === 0 ? (
                  <option value="">No paid messes loaded</option>
                ) : (
                  paidMesses.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.block})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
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
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2 text-xs text-white"
                >
                  <option value="BREAKFAST">BREAKFAST</option>
                  <option value="LUNCH">LUNCH</option>
                  <option value="SNACKS">SNACKS</option>
                  <option value="DINNER">DINNER</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="mc-count" className="block text-xs text-[#d4d4dc]">
                  MRP Credits (min 100)
                </label>
                <input
                  id="mc-count"
                  type="number"
                  min={100}
                  max={9000}
                  value={newCreditsCount}
                  onChange={(e) => setNewCreditsCount(e.target.value)}
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 font-mono-tabular text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mc-price" className="block text-xs text-[#d4d4dc]">
                  Price (₹)
                </label>
                <input
                  id="mc-price"
                  type="number"
                  min={0}
                  max={9000}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 font-mono-tabular text-xs text-white"
                />
              </div>
            </div>

            {!session?.user.phone && (
              <div className="space-y-1">
                <label htmlFor="mc-phone" className="block text-xs text-[#d4d4dc]">
                  Your Phone Number (shown to buyer on Buy Credits)
                </label>
                <input
                  id="mc-phone"
                  type="tel"
                  minLength={7}
                  maxLength={20}
                  value={sellerPhone}
                  onChange={(e) => setSellerPhone(e.target.value)}
                  placeholder="e.g. +91 9876543210"
                  className="h-9 w-full rounded border border-[#272730] bg-black px-2.5 text-xs text-white placeholder:text-[#7c7c8e]"
                />
              </div>
            )}

            {sellError && (
              <div
                role="alert"
                className="rounded border border-[#ff4d5a]/60 bg-[#2a0c10] px-3 py-2 text-xs text-[#ff9aa2]"
              >
                {sellError}
              </div>
            )}

            <button
              type="submit"
              disabled={!session || !newMessId || posting}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-white text-xs font-bold text-black hover:bg-[#e8e8ee] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!session ? 'Sign in to Sell Credits' : posting ? 'Posting...' : 'Post Sell Request'}
            </button>
          </form>
        </section>
      </div>

      {/* Menu + Take Me There Modal */}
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
                  {selectedMess.block} · {selectedMess.type} · ~
                  {selectedMess.queue.estimatedWaitMinutes}m wait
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
                <p className="text-xs text-[#a69888]">
                  No menu items available for this day.
                </p>
              ) : (
                menuEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded border border-[#3d342b] bg-[#1a1714] p-3.5"
                  >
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
    </div>
  );
}
