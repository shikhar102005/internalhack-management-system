import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Clock3, Coins, Copy, Navigation, Plus, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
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
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const tabs = [{ id: 'messes', label: 'Messes & queues' }, { id: 'credits', label: 'Mess credits' }] as const;
type View = typeof tabs[number]['id'] | 'publish';
const listingsPath = '/api/v1/dining/mess-credits/listings';

export function DiningPage() {
  const [view, setView] = useState<View>('messes');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [selectedPaidMessFilter, setSelectedPaidMessFilter] = useState<string>('ALL');
  const [busyListingId, setBusyListingId] = useState<string | null>(null);
  const [connectedTx, setConnectedTx] = useState<MessCreditTransactionRecord | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [sellError, setSellError] = useState('');
  const [newMessId, setNewMessId] = useState('');
  const [newCreditsCount, setNewCreditsCount] = useState('100');
  const [newPrice, setNewPrice] = useState('75');
  const [sellerPhone, setSellerPhone] = useState(() => getStoredSession()?.user.phone ?? '');
  const [newMealType, setNewMealType] = useState<'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER'>('DINNER');
  const [selectedMess, setSelectedMess] = useState<MessRecord | null>(null);
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [menuEntries, setMenuEntries] = useState<MessMenuRecord[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const navigate = useNavigate();

  const messesResource = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const listingsResource = useDashboardResource<{ listings: MessCreditListingRecord[] }>(
    `${listingsPath}?status=OPEN`,
    revision
  );
  const session = getStoredSession();
  const balancesResource = useDashboardResource<{ balances: MessCreditBalanceRecord[] }>(
    session ? '/api/v1/dining/mess-credits/balances' : '',
    revision
  );
  const transactionsResource = useDashboardResource<{ transactions: MessCreditTransactionRecord[] }>(
    session ? '/api/v1/dining/mess-credits/transactions' : '',
    revision
  );

  const messes = messesResource.data?.messes ?? [];
  const listings = listingsResource.data?.listings ?? [];
  const balances = session ? (balancesResource.data?.balances ?? []) : [];
  const transactions = session ? (transactionsResource.data?.transactions ?? []) : [];
  const paidMesses = messes.filter((m) => m.type === 'PAID');
  const effectiveNewMessId = newMessId || paidMesses[0]?.id || '';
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

  async function handleCreateListing(e: React.FormEvent) {
    e.preventDefault();
    if (posting || !effectiveNewMessId) return;
    setFeedback(undefined);
    setSellError('');
    const parsedCredits = Number(newCreditsCount);
    if (!Number.isInteger(parsedCredits) || parsedCredits < 100 || parsedCredits > 9000) {
      const msg = 'MRP credits must be at least 100 (and within monthly limit).';
      setSellError(msg);
      setFeedback({ text: msg, error: true });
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
      await apiRequest(listingsPath, {
        method: 'POST',
        body: JSON.stringify({
          messId: effectiveNewMessId,
          mealType: newMealType,
          validDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          creditsCount: parsedCredits,
          askingPriceInr: Number(newPrice) || 75,
        }),
      });
      setNewCreditsCount('100');
      setFeedback({ text: 'MRP credit sell request published for your Paid Mess.' });
      setRevision((v) => v + 1);
      setView('credits');
    } catch (err: unknown) {
      const msg = dashboardError(err, 'Failed to post MRP credit listing.');
      setSellError(msg);
      setFeedback({ text: msg, error: true });
    } finally {
      setPosting(false);
    }
  }

  async function handleBuyListing(listing: MessCreditListingRecord) {
    if (!session || busyListingId) return;
    setBusyListingId(listing.id);
    setFeedback(undefined);
    try {
      const res = await apiRequest<{ transaction: MessCreditTransactionRecord }>(
        `${listingsPath}/${listing.id}/buy`,
        { method: 'POST' }
      );
      setConnectedTx(res.transaction);
      setFeedback({
        text: `Requested ${listing.creditsCount} MRP credit(s) from ${listing.seller.fullName} for ${listing.mess.name} (₹${listing.askingPriceInr}).`,
      });
      setRevision((v) => v + 1);
    } catch (err: unknown) {
      setFeedback({ text: dashboardError(err, 'Failed to buy MRP credits.'), error: true });
    } finally {
      setBusyListingId(null);
    }
  }

  async function handleCancelListing(listingId: string) {
    if (!session || busyListingId) return;
    setBusyListingId(listingId);
    setFeedback(undefined);
    try {
      await apiRequest(`${listingsPath}/${listingId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'CANCELLED' }),
      });
      setFeedback({ text: 'MRP credit listing cancelled.' });
      setRevision((v) => v + 1);
    } catch (err: unknown) {
      setFeedback({ text: dashboardError(err, 'Failed to cancel listing.'), error: true });
    } finally {
      setBusyListingId(null);
    }
  }

  async function handleTransactionAction(txId: string, action: 'complete' | 'cancel') {
    setFeedback(undefined);
    try {
      await apiRequest(`/api/v1/dining/mess-credits/transactions/${txId}/${action}`, {
        method: 'POST',
      });
      setFeedback({
        text:
          action === 'complete'
            ? 'MRP credit transfer completed.'
            : 'MRP credit transaction cancelled and listing reopened.',
      });
      setRevision((v) => v + 1);
    } catch (err: unknown) {
      setFeedback({ text: dashboardError(err, `Failed to ${action} transaction.`), error: true });
    }
  }

  async function handleCopySellerPhone(phone: string) {
    try {
      await navigator.clipboard?.writeText(phone);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts
    }
    setCopiedPhone(phone);
    setFeedback({ text: 'Seller phone number copied to clipboard.' });
  }

  return (
    <DashboardPage title="Dining & Credits" icon={UtensilsCrossed} color="green">
      {view !== 'publish' && (
        <DashboardTabs tabs={tabs} selected={view} onSelect={setView} label="Dining sections" />
      )}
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
            limit={2}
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

        {view === 'credits' && (
          <div className="space-y-4">
            <div className="dash-row dash-between">
              <div className="dash-row">
                <Coins aria-hidden="true" />
                <h2>Credits Available</h2>
              </div>
              {session ? (
                <button
                  type="button"
                  className="dash-button dash-primary"
                  onClick={() => setView('publish')}
                >
                  <Plus aria-hidden="true" /> Post Sell Request
                </button>
              ) : (
                <Link className="dash-button" to="/login">
                  Sign in to sell credits
                </Link>
              )}
            </div>

            <p className="dash-meta">
              MRP credits are only usable in Paid Messes across blocks. Pick which paid mess you
              want below to see who is selling credits and at what price.
            </p>

            {session && balances.length > 0 && (
              <div className="dash-row" style={{ flexWrap: 'wrap' }}>
                {balances.map((bal) => (
                  <span key={bal.messId} className="dash-chip dash-chip-good">
                    {bal.messName ?? bal.mess?.name ?? bal.messCode ?? 'Paid Mess'}:{' '}
                    {bal.remainingCredits} MRP credits
                  </span>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-white">Which paid mess do you want?</p>
              <div className="dash-row" role="group" aria-label="Filter credits by paid mess" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setSelectedPaidMessFilter('ALL')}
                  className={`dash-button${selectedPaidMessFilter === 'ALL' ? ' dash-primary' : ''}`}
                >
                  All Paid Messes
                </button>
                {paidMesses.map((mess) => (
                  <button
                    key={mess.id}
                    type="button"
                    onClick={() => setSelectedPaidMessFilter(mess.id)}
                    className={`dash-button${selectedPaidMessFilter === mess.id ? ' dash-primary' : ''}`}
                  >
                    {mess.name}
                  </button>
                ))}
              </div>
            </div>

            {connectedTx && (
              <div className="dash-card">
                <div className="dash-row dash-between">
                  <div>
                    <p className="font-semibold text-white">
                      Connect with {connectedTx.seller.fullName} ({connectedTx.mess.name})
                    </p>
                    <p className="dash-meta">
                      {connectedTx.seller.phone
                        ? 'Click Get Connected to copy the seller’s phone number.'
                        : 'Seller has not saved a phone number yet.'}
                    </p>
                  </div>
                  {connectedTx.seller.phone && (
                    <button
                      type="button"
                      onClick={() => void handleCopySellerPhone(connectedTx.seller.phone!)}
                      className="dash-button dash-primary"
                    >
                      {copiedPhone === connectedTx.seller.phone ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                      <span>
                        {copiedPhone === connectedTx.seller.phone ? 'Copied' : 'Get Connected'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <DashboardPages
              items={visibleListings}
              label="Mess credit"
              limit={2}
              empty={
                listingsResource.loading
                  ? 'Loading credits…'
                  : listingsResource.failed
                    ? 'Mess credits are unavailable.'
                    : 'No MRP credits are currently listed for this paid mess.'
              }
              renderItem={(item) => {
                const isOwnListing = session?.user.id === item.seller.id;
                return (
                  <article key={item.id} className="dash-card">
                    <div className="dash-row dash-between">
                      <h3>
                        {item.mess.name} ({item.mess.block})
                      </h3>
                      <strong className="dash-money">₹{item.askingPriceInr}</strong>
                    </div>
                    <p className="dash-meta">
                      Seller: {item.seller.fullName} · {item.creditsCount} MRP credit(s) ·{' '}
                      {item.mealType}
                    </p>
                    <div className="dash-row">
                      {!session ? (
                        <Link className="dash-link" to="/login">
                          Sign in to buy
                        </Link>
                      ) : isOwnListing ? (
                        <button
                          type="button"
                          className="dash-button"
                          disabled={busyListingId === item.id}
                          onClick={() => void handleCancelListing(item.id)}
                        >
                          Cancel Listing
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="dash-button dash-primary"
                          disabled={busyListingId === item.id}
                          onClick={() => void handleBuyListing(item)}
                        >
                          <ShoppingBag aria-hidden="true" />
                          <span>Buy Credits</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              }}
            />

            {session && transactions.length > 0 && (
              <div className="dash-card space-y-2">
                <h3>Your MRP Credit Requests</h3>
                {transactions.slice(0, 5).map((tx) => (
                  <div key={tx.id} className="dash-row dash-between">
                    <div>
                      <strong>{tx.mess.name}</strong>{' '}
                      <span className="dash-meta">
                        {tx.creditsCount} MRP credit(s) · ₹{tx.amountInr} ({tx.seller.fullName} →{' '}
                        {tx.buyer.fullName})
                      </span>
                    </div>
                    <div className="dash-row">
                      {tx.status === 'PENDING' && tx.buyer.id === session.user.id && tx.seller.phone && (
                        <button
                          type="button"
                          onClick={() => void handleCopySellerPhone(tx.seller.phone!)}
                          className="dash-button dash-primary"
                        >
                          {copiedPhone === tx.seller.phone ? (
                            <Check aria-hidden="true" />
                          ) : (
                            <Copy aria-hidden="true" />
                          )}
                          <span>{copiedPhone === tx.seller.phone ? 'Copied' : 'Get Connected'}</span>
                        </button>
                      )}
                      <span className="dash-chip">{tx.status}</span>
                      {tx.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            className="dash-button"
                            onClick={() => void handleTransactionAction(tx.id, 'complete')}
                          >
                            Complete
                          </button>
                          <button
                            type="button"
                            className="dash-button"
                            onClick={() => void handleTransactionAction(tx.id, 'cancel')}
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {view === 'publish' && (
          <form className="dash-form dash-card" onSubmit={(e) => void handleCreateListing(e)}>
            <h2>Sell Paid Mess MRP Credits</h2>
            <p className="dash-meta">
              Only available for Paid Messes. Choose your paid mess, how many credits to sell, and
              your MRP price.
            </p>
            <div className="dash-form-fields">
              <label>
                <span>Paid Mess</span>
                <select
                  aria-label="Paid Mess"
                  value={effectiveNewMessId}
                  onChange={(e) => setNewMessId(e.target.value)}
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
              </label>
              <label>
                <span>Meal</span>
                <select
                  aria-label="Meal"
                  value={newMealType}
                  onChange={(e) =>
                    setNewMealType(e.target.value as 'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER')
                  }
                >
                  <option value="BREAKFAST">BREAKFAST</option>
                  <option value="LUNCH">LUNCH</option>
                  <option value="SNACKS">SNACKS</option>
                  <option value="DINNER">DINNER</option>
                </select>
              </label>
              <label>
                <span>MRP Credits (min 100)</span>
                <input
                  type="number"
                  min={100}
                  max={9000}
                  value={newCreditsCount}
                  onChange={(e) => setNewCreditsCount(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Price (₹)</span>
                <input
                  type="number"
                  min={0}
                  max={9000}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  required
                />
              </label>
              {!session?.user.phone && (
                <label>
                  <span>Your Phone Number</span>
                  <input
                    type="tel"
                    minLength={7}
                    maxLength={20}
                    value={sellerPhone}
                    onChange={(e) => setSellerPhone(e.target.value)}
                    placeholder="e.g. +91 9876543210"
                  />
                </label>
              )}
            </div>
            {sellError && (
              <p className="dash-feedback dash-error" role="alert">
                {sellError}
              </p>
            )}
            <div className="dash-row">
              <button
                type="submit"
                className="dash-button dash-primary"
                disabled={!session || !effectiveNewMessId || posting}
              >
                {!session ? 'Sign in to Sell Credits' : posting ? 'Posting...' : 'Post Sell Request'}
              </button>
              <button type="button" className="dash-button" onClick={() => setView('credits')}>
                Cancel
              </button>
            </div>
          </form>
        )}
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
                onClick={() => setSelectedMess(null)}
                className="h-9 cursor-pointer rounded border border-[#3d342b] px-3 text-xs font-medium text-[#c4b6a6] hover:bg-[#322b24]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => handleTakeMeThere(selectedMess)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded bg-[#e3a857] px-3.5 text-xs font-bold text-[#1a1714] hover:bg-[#eab870]"
              >
                <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Take Me There</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardPage>
  );
}
