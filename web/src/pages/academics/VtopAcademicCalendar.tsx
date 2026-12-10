import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AcademicCalendarResult, AcademicCalendarSnapshot } from '../../../../shared/academic-calendar.ts';
import { usePageLog } from '../../components/PageLog.tsx';
import { apiRequest } from '../../lib/api.ts';

const endpoint = '/api/v1/integration/vtop/calendar';
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayTypes = [
  { id: 'exam', label: 'Exam', pattern: /\b(?:exam(?:ination)?|CAT\s*[-–]?\s*[IV12]+|FAT)\b/i },
  { id: 'holiday', label: 'Holiday', pattern: /\b(?:holiday|vacation|no instructional)\b/i },
  { id: 'class', label: 'Class day', pattern: /^instructional day\b/i },
] as const;
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' });
const todayInVellore = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
const calendarSync = (token: string, groupId?: string, signal?: AbortSignal) => apiRequest<AcademicCalendarResult>(endpoint + '/sync', {
  token, renewSession: true, signal, method: 'POST', body: JSON.stringify(groupId ? { groupId } : {}),
});

function MonthView({ calendar }: { calendar: AcademicCalendarSnapshot }) {
  const today = todayInVellore();
  const [monthIndex, setMonthIndex] = useState(() => Math.max(0, calendar.months.findIndex(({ month }) => today.startsWith(month))));
  const [selected, setSelected] = useState(today);
  const month = calendar.months[monthIndex];
  if (!month) return <p className="academic-state">VTOP listed no calendar months.</p>;

  const monthStart = new Date(month.month + '-01T00:00:00Z');
  const offset = (monthStart.getUTCDay() + 6) % 7;
  const day = month.days.find(({ date }) => date === selected) ?? month.days[0];
  const monthLabel = monthFormat.format(monthStart);
  const currentMonth = calendar.months.findIndex(({ month }) => today.startsWith(month));

  function goToMonth(index: number) {
    const next = calendar.months[index];
    if (!next) return;
    setMonthIndex(index);
    setSelected(index === currentMonth ? today : next.days[0]?.date ?? '');
  }

  return <section className="academic-calendar" aria-label="VTOP academic calendar">
    <header className="academic-calendar-header">
      <div>
        <h2 className="academic-subtitle"><CalendarDays aria-hidden="true" /> {monthLabel}</h2>
        <p>{calendar.semester} · {calendar.classGroup}</p>
      </div>
      <div className="academic-calendar-controls">
        {currentMonth >= 0 && <button type="button" className="academic-button academic-secondary"
          onClick={() => goToMonth(currentMonth)}>Today</button>}
        <button type="button" className="academic-button academic-secondary" aria-label="Previous month" disabled={monthIndex === 0}
          onClick={() => goToMonth(monthIndex - 1)}><ChevronLeft aria-hidden="true" /></button>
        <select aria-label="Jump to month" value={monthIndex} onChange={(event) => goToMonth(Number(event.target.value))}>
          {calendar.months.map(({ month }, index) => (
            <option key={month} value={index}>{monthFormat.format(new Date(month + '-01T00:00:00Z'))}</option>
          ))}
        </select>
        <button type="button" className="academic-button academic-secondary" aria-label="Next month" disabled={monthIndex === calendar.months.length - 1}
          onClick={() => goToMonth(monthIndex + 1)}><ChevronRight aria-hidden="true" /></button>
      </div>
    </header>
    <div className="academic-calendar-body">
      <div className="academic-calendar-month">
        <div className="academic-calendar-grid" role="group" aria-label={monthLabel}>
          {weekdays.map((name) => <strong key={name} className="academic-calendar-weekday">{name}</strong>)}
          {Array.from({ length: offset }, (_, index) => <span key={'empty-' + index} aria-hidden="true" />)}
          {month.days.map(({ date, details }) => {
            const types = dayTypes.filter(({ pattern }) => details.some((detail) => pattern.test(detail)));
            return <button type="button" key={date} className="academic-calendar-day" data-type={types[0]?.id}
              aria-label={[dayFormat.format(new Date(date + 'T00:00:00Z')), ...types.map(({ label }) => label)].join(', ')}
              aria-current={today === date ? 'date' : undefined}
              aria-pressed={day?.date === date} onClick={() => setSelected(date)}>
              <span>{Number(date.slice(-2))}</span>
              {!!types.length && <span className="academic-calendar-markers" aria-hidden="true">
                {types.map(({ id }) => <i key={id} data-type={id} />)}
              </span>}
            </button>;
          })}
        </div>
        <ul className="academic-calendar-legend" aria-label="Calendar key">
          {dayTypes.map(({ id, label }) => <li key={id}><i data-type={id} aria-hidden="true" />{label}</li>)}
        </ul>
      </div>
      {day && <section className="academic-calendar-details" aria-live="polite" aria-label="Selected date">
        <h3><time dateTime={day.date}>{dayFormat.format(new Date(day.date + 'T00:00:00Z'))}</time></h3>
        {day.details.length ? <ul>{day.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>
          : <p>VTOP lists no details for this date.</p>}
      </section>}
    </div>
  </section>;
}

export function VtopAcademicCalendar({ token }: { token?: string }) {
  const log = usePageLog();
  const [result, setResult] = useState<AcademicCalendarResult>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [groupId, setGroupId] = useState('');

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const { signal } = controller;
    void apiRequest<AcademicCalendarResult>(endpoint, { token, renewSession: true, signal, cache: 'no-store' })
      .then(async (cached) => {
        if (signal.aborted) return;
        setResult(cached);
        if (cached.state === 'empty' && cached.canSync) {
          setBusy(true);
          const next = await calendarSync(token, undefined, signal);
          if (signal.aborted) return;
          setResult(next);
          if (next.state === 'ready') log({ text: 'Academic calendar synced from VTOP.' });
        }
      }).catch((error: unknown) => {
        if (signal.aborted) return;
        setFailed(true);
        log({ text: error instanceof Error ? error.message : 'Could not load the academic calendar.', error: true });
      }).finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [token, log]);

  async function syncCalendar() {
    if (!token || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await calendarSync(token, groupId || undefined);
      setResult(next);
      if (next.state === 'ready') log({ text: 'Academic calendar synced from VTOP.' });
    } catch (error) {
      setFailed(true);
      log({ text: error instanceof Error ? error.message : 'Could not sync the academic calendar.', error: true });
    } finally {
      setBusy(false);
    }
  }

  if (!token) return <div className="academic-state"><p>Sign in to view your VTOP calendar.</p><Link className="academic-button" to="/login">Sign in</Link></div>;
  if (busy || (!result && !failed)) return <p className="academic-state" role="status">{busy ? 'Syncing academic calendar…' : 'Loading academic calendar…'}</p>;
  if (result?.state === 'ready') return <MonthView calendar={result.calendar} />;
  if (result?.state === 'empty' && !result.canSync) return <div className="academic-state">
    <p>Connect your VTOP Student Portal to load the academic calendar.</p>
    <Link className="academic-button" to="/dashboard/notifications">Connect VTOP</Link>
  </div>;

  return <div className="academic-state">
    {result?.state === 'select-group' && <label className="academic-select">
      <span>Class group for {result.semester}</span>
      <select value={groupId} onChange={(event) => setGroupId(event.target.value)}>
        <option value="">Choose your class group</option>
        {result.groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>}
    {failed && <p>Academic calendar unavailable. See the page log for details.</p>}
    <div className="academic-row">
      <button type="button" className="academic-button" disabled={result?.state === 'select-group' && !groupId}
        onClick={() => void syncCalendar()}><RefreshCw aria-hidden="true" /> Sync calendar</button>
      {failed && <Link className="academic-button academic-secondary" to="/dashboard/notifications">Check VTOP connection</Link>}
    </div>
  </div>;
}
