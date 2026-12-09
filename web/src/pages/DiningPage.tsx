import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, UtensilsCrossed } from 'lucide-react';
import { DashboardPage, DashboardPages, DashboardTabs, dashboardError } from '../components/DashboardPage.tsx';
import { apiRequest, getStoredSession, type MessCreditListingRecord, type MessRecord } from '../lib/api.ts';
import { useDashboardResource } from '../lib/dashboard-resource.ts';

const tabs = [{ id: 'messes', label: 'Messes & queues' }, { id: 'credits', label: 'Mess credits' }] as const;
type View = typeof tabs[number]['id'] | 'publish';
const listingsPath = '/api/v1/dining/mess-credits/listings';

export function DiningPage() {
  const [view, setView] = useState<View>('messes');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [pending, setPending] = useState('');
  const [inquiry, setInquiry] = useState('');
  const messes = useDashboardResource<{ messes: MessRecord[] }>('/api/v1/dining/messes');
  const listings = useDashboardResource<{ listings: MessCreditListingRecord[] }>(listingsPath + '?status=OPEN', revision);
  const session = getStoredSession();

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
          </article>} />}
        {view === 'credits' && <>
          <div className="dash-row dash-between">
            {session ? <button type="button" className="dash-button" onClick={() => setView('publish')}>Post a mess credit</button> :
              <Link className="dash-button" to="/dashboard/notifications">Sign in to post a credit</Link>}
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
    </DashboardPage>
  );
}
