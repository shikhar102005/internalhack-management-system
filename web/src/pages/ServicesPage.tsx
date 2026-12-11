import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Hourglass,
  KeyRound,
  Lock,
  PlusCircle,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Trash2,
  WashingMachine,
  X,
} from 'lucide-react';
import { DashboardPage, dashboardError } from '../components/DashboardPage.tsx';
import { ApiRequestError, apiRequest, getStoredSession } from '../lib/api.ts';

interface ChotaDhobiWashRecord {
  id: string;
  slNo?: string;
  orderNo?: string;
  date: string;
  status: string;
  clothesCount?: string;
  qrUrl?: string | null;
  qrImageDataUrl?: string | null;
  remarks?: string;
}

interface ChotaDhobiFormField {
  name: string;
  label: string;
  type: string;
  required?: boolean;
  defaultValue?: string;
  options?: Array<{ value: string; label: string }>;
}

interface ChotaDhobiDashboard {
  applicationNumber: string;
  studentName?: string;
  hostelRoom?: string;
  washesRemaining?: string;
  totalWashes?: string;
  createdWashCount?: string;
  inProgressCount?: string;
  remainingWashCount?: string;
  planName?: string;
  createWashFields?: ChotaDhobiFormField[];
  inProgress: ChotaDhobiWashRecord[];
  createdWashes: ChotaDhobiWashRecord[];
  washHistory: ChotaDhobiWashRecord[];
  washes: ChotaDhobiWashRecord[];
  capturedAt: string;
}

interface ChotaDhobiStatusResponse {
  connected: boolean;
  savedCredentials: boolean;
  applicationNumber: string | null;
  syncedAt: string | null;
  dashboard: ChotaDhobiDashboard | null;
}

const dhobiSections = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'create', label: 'Create Wash' },
  { id: 'in-progress', label: 'In Progress' },
  { id: 'created', label: 'Created Wash' },
  { id: 'history', label: 'Wash History' },
] as const;

export function ServicesPage() {
  const session = getStoredSession();
  const [dhobiSection, setDhobiSection] = useState<(typeof dhobiSections)[number]['id']>('dashboard');
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  const [dhobi, setDhobi] = useState<ChotaDhobiStatusResponse | null>(null);
  const [dhobiBusy, setDhobiBusy] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  const [appNumber, setAppNumber] = useState(session?.user.regNo ?? '');
  const [password, setPassword] = useState('');
  const [saveCredentials, setSaveCredentials] = useState(true);

  const [clothesCount, setClothesCount] = useState(8);
  const [washType, setWashType] = useState('Normal Wash');
  const [remarks, setRemarks] = useState('');
  const [extraFields, setExtraFields] = useState<Record<string, string>>({});

  const [activeQr, setActiveQr] = useState<{
    orderNo?: string;
    clothesCount?: string;
    status?: string;
    date?: string;
    qrImageDataUrl?: string | null;
    qrText?: string | null;
    loading?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!getStoredSession()) return;
    let active = true;
    void apiRequest<ChotaDhobiStatusResponse>('/api/v1/services/chota-dhobi')
      .then((res) => {
        if (!active) return;
        setDhobi(res);
        if (res.applicationNumber) setAppNumber(res.applicationNumber);
      })
      .catch(() => {
        // Non-critical if offline
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  async function handleViewQr(wash: ChotaDhobiWashRecord) {
    if (wash.qrImageDataUrl) {
      setActiveQr({
        orderNo: wash.orderNo,
        clothesCount: wash.clothesCount,
        status: wash.status,
        date: wash.date,
        qrImageDataUrl: wash.qrImageDataUrl,
      });
      return;
    }
    setActiveQr({
      orderNo: wash.orderNo,
      clothesCount: wash.clothesCount,
      status: wash.status,
      date: wash.date,
      loading: true,
    });
    try {
      const res = await apiRequest<{ orderNo: string | null; qrImageDataUrl: string | null; qrText: string | null }>(
        '/api/v1/services/chota-dhobi/qr',
        {
          method: 'POST',
          body: JSON.stringify({
            qrUrl: wash.qrUrl ?? undefined,
            orderNo: wash.orderNo ?? undefined,
          }),
        }
      );
      setActiveQr({
        orderNo: res.orderNo ?? wash.orderNo,
        clothesCount: wash.clothesCount,
        status: wash.status,
        date: wash.date,
        qrImageDataUrl: res.qrImageDataUrl,
        qrText: res.qrText,
        loading: false,
      });
    } catch (err: unknown) {
      setActiveQr(null);
      if (err instanceof ApiRequestError && err.status === 409) setReconnect(true);
      setFeedback({ text: dashboardError(err, 'Could not load QR code for this order.'), error: true });
    }
  }

  async function handleDhobiConnect(e: FormEvent) {
    e.preventDefault();
    if (!session || dhobiBusy) return;
    setDhobiBusy(true);
    setFeedback(undefined);
    try {
      const res = await apiRequest<ChotaDhobiStatusResponse>('/api/v1/services/chota-dhobi/connect', {
        method: 'POST',
        body: JSON.stringify({
          applicationNumber: appNumber.trim(),
          password,
          saveCredentials,
        }),
      });
      setDhobi(res);
      setPassword('');
      setReconnect(false);
      setFeedback({ text: res.savedCredentials ? 'Chota Dhobi connected. Credentials saved.' : 'Chota Dhobi connected.' });
    } catch (err: unknown) {
      setFeedback({ text: dashboardError(err, 'Could not sign in to Chota Dhobi.'), error: true });
    } finally {
      setDhobiBusy(false);
    }
  }

  async function handleDhobiSync() {
    if (!session || dhobiBusy) return;
    setDhobiBusy(true);
    setFeedback(undefined);
    try {
      const res = await apiRequest<ChotaDhobiStatusResponse>('/api/v1/services/chota-dhobi/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setDhobi(res);
      setFeedback({ text: 'Chota Dhobi dashboard, counts, and wash lists refreshed.' });
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 409) setReconnect(true);
      setFeedback({ text: dashboardError(err, 'Could not refresh Chota Dhobi.'), error: true });
    } finally {
      setDhobiBusy(false);
    }
  }

  async function handleMakeWash(e: FormEvent) {
    e.preventDefault();
    if (!session || dhobiBusy) return;
    setDhobiBusy(true);
    setFeedback(undefined);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        dashboard: ChotaDhobiDashboard | null;
        createdOrder?: ChotaDhobiWashRecord | null;
        syncedAt: string;
      }>('/api/v1/services/chota-dhobi/wash', {
        method: 'POST',
        body: JSON.stringify({
          clothesCount: Number(clothesCount),
          washType: washType.trim() || undefined,
          remarks: remarks.trim() || undefined,
          ...(Object.keys(extraFields).length ? { extraFields } : {}),
        }),
      });
      setDhobi((prev) =>
        prev
          ? { ...prev, dashboard: res.dashboard ?? prev.dashboard, syncedAt: res.syncedAt }
          : prev
      );
      setFeedback({ text: res.message, error: !res.ok });
      if (res.ok) {
        setRemarks('');
        setDhobiSection('created');
        if (res.createdOrder) {
          if (res.createdOrder.qrImageDataUrl) {
            setActiveQr({
              orderNo: res.createdOrder.orderNo,
              clothesCount: res.createdOrder.clothesCount,
              status: res.createdOrder.status,
              date: res.createdOrder.date,
              qrImageDataUrl: res.createdOrder.qrImageDataUrl,
            });
          } else {
            void handleViewQr(res.createdOrder);
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 409) setReconnect(true);
      setFeedback({ text: dashboardError(err, 'Could not submit wash request.'), error: true });
    } finally {
      setDhobiBusy(false);
    }
  }

  async function handleDhobiDisconnect() {
    if (!session || dhobiBusy) return;
    setDhobiBusy(true);
    setFeedback(undefined);
    try {
      await apiRequest('/api/v1/services/chota-dhobi/credentials', { method: 'DELETE' });
      setDhobi({
        connected: false,
        savedCredentials: false,
        applicationNumber: session.user.regNo ?? null,
        syncedAt: null,
        dashboard: null,
      });
      setActiveQr(null);
      setPassword('');
      setFeedback({ text: 'Chota Dhobi credentials removed from your profile.' });
    } catch (err: unknown) {
      setFeedback({ text: dashboardError(err, 'Could not disconnect Chota Dhobi.'), error: true });
    } finally {
      setDhobiBusy(false);
    }
  }

  const d = dhobi?.dashboard;
  const createdCount = d?.createdWashCount ?? String(d?.createdWashes?.length ?? 0);
  const inProgressCount = d?.inProgressCount ?? String(d?.inProgress?.length ?? 0);
  const remainingCount = d?.remainingWashCount ?? d?.washesRemaining ?? '—';

  const renderWashOrdersTable = (items: ChotaDhobiWashRecord[], heading: string, emptyText: string) => (
    <section className="dash-card dash-form">
      <div className="dash-row dash-between">
        <h2>{heading}</h2>
        <span className="dash-chip">{items.length} order(s)</span>
      </div>

      {items.length === 0 ? (
        <div className="dash-empty">{emptyText}</div>
      ) : (
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <table
            className="w-full border-collapse text-left text-xs whitespace-nowrap"
            style={{ minWidth: '540px', overflowWrap: 'normal' }}
          >
            <thead>
              <tr className="border-b-2 border-[#111]">
                <th className="px-3 py-2 font-bold">Sl. No</th>
                <th className="px-3 py-2 font-bold">Order No</th>
                <th className="px-3 py-2 font-bold">Clothes</th>
                <th className="px-3 py-2 font-bold">Status</th>
                <th className="px-3 py-2 font-bold">QR Code</th>
                <th className="px-3 py-2 font-bold">Date</th>
              </tr>
            </thead>
            <tbody>
              {items.map((wash, idx) => {
                const canViewQr = Boolean(
                  wash.qrUrl || wash.qrImageDataUrl || /order_created|created/i.test(wash.status)
                );
                return (
                  <tr key={wash.id} className="border-b border-[#111]/20">
                    <td className="px-3 py-2.5 font-mono-tabular">{wash.slNo ?? idx + 1}</td>
                    <td className="px-3 py-2.5 font-mono-tabular font-semibold">{wash.orderNo ?? '—'}</td>
                    <td className="px-3 py-2.5 font-mono-tabular">{wash.clothesCount ?? '—'}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`dash-chip ${
                          /dispatched|completed|delivered/i.test(wash.status)
                            ? 'dash-chip-good'
                            : /created|progress|pending/i.test(wash.status)
                              ? 'dash-chip-warn'
                              : ''
                        }`}
                      >
                        {wash.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {canViewQr ? (
                        <button
                          type="button"
                          onClick={() => void handleViewQr(wash)}
                          className="dash-button dash-primary"
                          style={{ minHeight: '30px', padding: '4px 10px' }}
                        >
                          <QrCode aria-hidden="true" />
                          <span>View QR</span>
                        </button>
                      ) : (
                        <span className="dash-meta">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular">{wash.date}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <DashboardPage title="Laundry" icon={WashingMachine} color="pink">
      <div className="dash-panel">
        {feedback && (
          <div
            className={`dash-feedback${feedback.error ? ' dash-error' : ''} dash-row`}
            role={feedback.error ? 'alert' : 'status'}
          >
            {feedback.error ? <ShieldAlert aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {activeQr && (
          <section className="dash-card dash-form" aria-label="Wash Order QR Code">
            <div className="dash-row dash-between">
              <div className="dash-row">
                <QrCode aria-hidden="true" />
                <h2>Wash Order QR Code</h2>
                {activeQr.orderNo && <span className="dash-chip">Order #{activeQr.orderNo}</span>}
                {activeQr.status && <span className="dash-chip dash-chip-warn">{activeQr.status}</span>}
              </div>
              <button
                type="button"
                onClick={() => setActiveQr(null)}
                className="dash-button"
                aria-label="Close QR code"
                style={{ minHeight: '32px', padding: '4px 10px' }}
              >
                <X aria-hidden="true" />
                <span>Close</span>
              </button>
            </div>
            <div className="dash-row" style={{ flexWrap: 'wrap', gap: '16px' }}>
              {activeQr.loading ? (
                <p className="dash-meta">Loading QR code from Chota Dhobi…</p>
              ) : activeQr.qrImageDataUrl ? (
                <img
                  src={activeQr.qrImageDataUrl}
                  alt={`QR Code for wash order ${activeQr.orderNo ?? ''}`}
                  className="h-44 w-44 border-2 border-[#111] bg-white p-2 object-contain"
                />
              ) : (
                <div className="dash-card">
                  <p className="font-mono-tabular text-sm font-bold">
                    {activeQr.qrText || activeQr.orderNo || 'Order Created'}
                  </p>
                  <p className="dash-meta">Show this order number at the Chota Dhobi counter.</p>
                </div>
              )}
              <div className="dash-form">
                {activeQr.clothesCount && <p><strong>Clothes:</strong> {activeQr.clothesCount}</p>}
                {activeQr.date && <p><strong>Date:</strong> {activeQr.date}</p>}
                <p className="dash-meta">Scan this QR at your hostel Chota Dhobi drop-off desk.</p>
              </div>
            </div>
          </section>
        )}

        {!session ? (
            <section className="dash-card dash-form">
              <div className="dash-row">
                <KeyRound aria-hidden="true" />
                <h2>Chota Dhobi (vitvellore.reussis.com)</h2>
              </div>
              <p className="dash-meta">
                Sign in with your VIT email first to link your Chota Dhobi account once, view
                Dashboard, Create Wash, In Progress, Created Wash, and Wash History directly.
              </p>
              <Link to="/login" className="dash-button dash-primary justify-self-start">
                Sign in to connect Chota Dhobi
              </Link>
            </section>
          ) : (
            <div className="dash-form">
              <section className="dash-card dash-form">
                <header className="dash-row dash-between">
                  <div className="dash-row">
                    <KeyRound aria-hidden="true" />
                    <h2>Chota Dhobi Portal</h2>
                    {dhobi?.connected && !reconnect ? (
                      <span className="dash-chip dash-chip-good">
                        {dhobi.savedCredentials ? 'Saved & Connected' : 'Connected'}
                      </span>
                    ) : (
                      <span className="dash-chip dash-chip-warn">Credentials Needed</span>
                    )}
                    {d?.studentName && <span className="dash-chip">{d.studentName}</span>}
                  </div>

                  {dhobi?.connected && (
                    <div className="dash-row" style={{ flexWrap: 'wrap' }}>
                      {!reconnect && <button type="button" className="dash-button" onClick={() => setReconnect(true)}>
                        <KeyRound aria-hidden="true" /> Reconnect
                      </button>}
                      <button
                        type="button"
                        disabled={dhobiBusy || reconnect}
                        onClick={() => void handleDhobiSync()}
                        className="dash-button dash-primary"
                      >
                        <RefreshCw className={dhobiBusy ? 'animate-spin' : undefined} aria-hidden="true" />
                        <span>{dhobiBusy ? 'Syncing…' : 'Refresh All'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={dhobiBusy}
                        onClick={() => void handleDhobiDisconnect()}
                        className="dash-button"
                      >
                        <Trash2 aria-hidden="true" />
                        <span>Logout / Disconnect</span>
                      </button>
                    </div>
                  )}
                </header>

                {!dhobi?.connected || reconnect ? (
                  <form onSubmit={(e) => void handleDhobiConnect(e)} className="dash-form">
                    <p className="dash-meta">
                      Enter your Chota Dhobi roll number and admission number. You can save these credentials to refresh future sessions.
                    </p>
                    <div className="dash-form-fields">
                      <label>
                        <span>Roll / Registration Number</span>
                        <input
                          type="text"
                          required
                          value={appNumber}
                          onChange={(e) => setAppNumber(e.target.value)}
                          placeholder="e.g. 25BBS0123"
                        />
                      </label>
                      <label>
                        <span>Admission Number / Password</span>
                        <input
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter Chota Dhobi password"
                        />
                      </label>
                    </div>
                    <div className="dash-row dash-between">
                      <div className="dash-row text-xs font-semibold">
                        <input
                          id="chota-dhobi-save"
                          type="checkbox"
                          checked={saveCredentials}
                          onChange={(e) => setSaveCredentials(e.target.checked)}
                          className="h-4 w-4 accent-[#111]"
                        />
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        <label htmlFor="chota-dhobi-save" className="cursor-pointer font-semibold">
                          Permanently save Chota Dhobi credentials (AES-256 encrypted)
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={dhobiBusy || !appNumber.trim() || !password}
                        className="dash-button dash-primary"
                      >
                        {dhobiBusy ? 'Connecting…' : 'Connect & Fetch Portal'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="dash-row" role="tablist" aria-label="Chota Dhobi sections" style={{ flexWrap: 'wrap' }}>
                    {dhobiSections.map((sec) => (
                      <button
                        key={sec.id}
                        type="button"
                        role="tab"
                        aria-selected={dhobiSection === sec.id}
                        onClick={() => setDhobiSection(sec.id)}
                        className={`dash-button${dhobiSection === sec.id ? ' dash-primary' : ''}`}
                      >
                        {sec.label}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {dhobi?.connected && dhobiSection === 'dashboard' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setDhobiSection('create')}
                    className="dash-card dash-form text-left"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="dash-row dash-between">
                      <span className="dash-chip dash-chip-good">Start New Order</span>
                      <PlusCircle aria-hidden="true" />
                    </div>
                    <h2>Create Wash</h2>
                    <p className="dash-meta">Click to start a new wash order and get your QR code.</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDhobiSection('created')}
                    className="dash-card dash-form text-left"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="dash-row dash-between">
                      <span className="dash-chip">Created Wash</span>
                      <CheckCircle2 aria-hidden="true" />
                    </div>
                    <h2>{createdCount}</h2>
                    <p className="dash-meta">Created wash orders with QR codes ready to scan.</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDhobiSection('in-progress')}
                    className="dash-card dash-form text-left"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="dash-row dash-between">
                      <span className="dash-chip dash-chip-warn">In Progress</span>
                      <Clock aria-hidden="true" />
                    </div>
                    <h2>{inProgressCount}</h2>
                    <p className="dash-meta">Orders currently being washed or ironed.</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDhobiSection('history')}
                    className="dash-card dash-form text-left"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="dash-row dash-between">
                      <span className="dash-chip dash-chip-good">Remaining Wash</span>
                      <Hourglass aria-hidden="true" />
                    </div>
                    <h2>{remainingCount}</h2>
                    <p className="dash-meta">
                      {d?.totalWashes ? `Out of ${d.totalWashes} total washes` : 'Remaining wash balance'} · View history
                    </p>
                  </button>
                </div>
              )}

              {dhobi?.connected && dhobiSection === 'create' && (
                <form onSubmit={(e) => void handleMakeWash(e)} className="dash-card dash-form">
                  <div className="dash-row dash-between">
                    <h2>Create Wash</h2>
                    <span className="dash-chip dash-chip-good">Remaining: {remainingCount}</span>
                  </div>
                  <div className="dash-form-fields sm:grid-cols-3">
                    <label>
                      <span>Number of Clothes</span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        required
                        value={clothesCount}
                        onChange={(e) => setClothesCount(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      <span>Wash Type</span>
                      <select value={washType} onChange={(e) => setWashType(e.target.value)}>
                        <option value="Normal Wash">Normal Wash</option>
                        <option value="Wash & Fold">Wash &amp; Fold</option>
                        <option value="Wash & Iron">Wash &amp; Iron</option>
                      </select>
                    </label>
                    <label>
                      <span>Notes (optional)</span>
                      <input
                        type="text"
                        maxLength={160}
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="e.g. Separate whites"
                      />
                    </label>
                  </div>

                  {d?.createWashFields &&
                    d.createWashFields.filter(
                      (f) => !/cloth|count|qty|quantity|type|service|remark|note|csrf/i.test(`${f.name} ${f.label}`)
                    ).length > 0 && (
                      <div className="dash-form-fields sm:grid-cols-2">
                        {d.createWashFields
                          .filter(
                            (f) => !/cloth|count|qty|quantity|type|service|remark|note|csrf/i.test(`${f.name} ${f.label}`)
                          )
                          .map((field) => (
                            <label key={field.name}>
                              <span>{field.label}</span>
                              {field.options && field.options.length > 0 ? (
                                <select
                                  required={field.required}
                                  value={extraFields[field.name] ?? field.defaultValue ?? field.options[0]?.value ?? ''}
                                  onChange={(e) =>
                                    setExtraFields((prev) => ({ ...prev, [field.name]: e.target.value }))
                                  }
                                >
                                  {field.options.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type={field.type === 'number' ? 'number' : 'text'}
                                  required={field.required}
                                  value={extraFields[field.name] ?? field.defaultValue ?? ''}
                                  onChange={(e) =>
                                    setExtraFields((prev) => ({ ...prev, [field.name]: e.target.value }))
                                  }
                                />
                              )}
                            </label>
                          ))}
                      </div>
                    )}

                  <button
                    type="submit"
                    disabled={dhobiBusy}
                    className="dash-button dash-primary justify-self-start"
                  >
                    {dhobiBusy ? 'Submitting Wash…' : 'Create Wash & Show QR'}
                  </button>
                </form>
              )}

              {dhobi?.connected &&
                dhobiSection === 'in-progress' &&
                renderWashOrdersTable(
                  d?.inProgress ?? [],
                  'My Wash Orders — In Progress',
                  'No washes currently in progress on Chota Dhobi.'
                )}

              {dhobi?.connected &&
                dhobiSection === 'created' &&
                renderWashOrdersTable(
                  d?.createdWashes ?? [],
                  'My Wash Orders — Created Wash',
                  'No newly created washes waiting on Chota Dhobi.'
                )}

              {dhobi?.connected &&
                dhobiSection === 'history' &&
                renderWashOrdersTable(
                  d?.washHistory ?? d?.washes ?? [],
                  'My Wash Orders — Wash History',
                  'No wash history records returned by Chota Dhobi yet.'
                )}
            </div>
          )}
      </div>
    </DashboardPage>
  );
}
