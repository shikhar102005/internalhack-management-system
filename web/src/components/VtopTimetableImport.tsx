import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { vtopOfficialLoginUrl } from '../../../shared/vtop-feedback.ts';
import type { VtopTimetableSnapshot } from '../../../shared/vtop-timetable-grid.mjs';
import { apiRequest } from '../lib/api.ts';
import { dashboardError } from './DashboardPage.tsx';

type TimetableImport = Pick<VtopTimetableSnapshot, 'semester' | 'semesterId' | 'slots'>;

export function VtopTimetableImport({ open, showPortalLink = true }: { open?: boolean; showPortalLink?: boolean }) {
  const [timetable, setTimetable] = useState<TimetableImport>();
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const inProgress = useRef(false);

  async function readTimetable(source: { file: File } | { clipboardHtml: string }) {
    if (inProgress.current) return;
    setError('');
    setSaved(false);
    setTimetable(undefined);
    if ('file' in source && (!/\.html?$/i.test(source.file.name) || source.file.size > 3 * 1024 * 1024)) {
      setError('Choose a VTOP timetable HTML file under 3 MB.');
      return;
    }
    if ('clipboardHtml' in source && (!source.clipboardHtml || source.clipboardHtml.length > 3 * 1024 * 1024)) {
      setError('Copy the timetable table in VTOP, or choose a saved HTML file below.');
      return;
    }
    inProgress.current = true;
    setReading(true);
    try {
      const { readVtopTimetablePage } = await import('../../../shared/vtop-timetable-grid.mjs');
      // Read the detached template without adding any nodes to the page.
      const template = document.createElement('template');
      template.innerHTML = 'file' in source ? await source.file.text() : source.clipboardHtml;
      const { semester, semesterId, slots } = readVtopTimetablePage(template.content, { copiedTable: 'clipboardHtml' in source });
      if (!slots.length || slots.length > 200) throw new Error('Unexpected number of class slots');
      setTimetable({ semester, semesterId, slots });
    } catch {
      setError('No timetable classes found. Open Academics → Time Table in VTOP, select your semester, and copy the full timetable table or save the page as HTML.');
    } finally {
      setReading(false);
      inProgress.current = false;
    }
  }

  async function saveTimetable() {
    if (!timetable || inProgress.current) return;
    inProgress.current = true;
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/v1/integration/vtop/timetable/import', {
        method: 'POST',
        body: JSON.stringify(timetable),
        signal: AbortSignal.timeout(12_000),
      });
      setSaved(true);
      setTimetable(undefined);
    } catch (err) {
      setError(dashboardError(err, 'Could not save the timetable. Try again.'));
    } finally {
      setSaving(false);
      inProgress.current = false;
    }
  }

  return (
    <details className="dash-feedback" open={open}>
      <summary className="cursor-pointer">Import from a signed-in VTOP tab</summary>
      <div className="dash-form">
        <p className="dash-meta">
          In VTOP, open Academics → Time Table and choose your semester. Copy the full timetable table and paste it here, or upload the page saved as HTML.
        </p>
        <div className="dash-form-fields">
          <label>
            <span>Paste the copied timetable</span>
            <textarea rows={2} disabled={reading || saving} placeholder="Select here and paste" onPaste={event => {
              event.preventDefault();
              event.currentTarget.value = '';
              void readTimetable({ clipboardHtml: event.clipboardData.getData('text/html') });
            }} />
          </label>
          <label>
            <span>VTOP timetable HTML</span>
            <input type="file" accept=".html,.htm,text/html" disabled={reading || saving} onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void readTimetable({ file });
              event.currentTarget.value = '';
            }} />
          </label>
        </div>
        {showPortalLink && <div className="dash-row">
          <a className="dash-button" href={vtopOfficialLoginUrl} target="_blank" rel="noreferrer">Open VTOP</a>
        </div>}
        {reading && <p role="status">Reading timetable…</p>}
        {error && <p className="dash-error" role="alert">{error}</p>}
        {timetable && (
          <div className="dash-row">
            <p role="status">{timetable.semester} · {timetable.slots.length} class slots ready to import.</p>
            <button type="button" className="dash-button dash-primary" disabled={saving} onClick={() => void saveTimetable()}>
              {saving ? 'Saving…' : 'Save timetable'}
            </button>
          </div>
        )}
        {saved && (
          <div className="dash-row">
            <p role="status">Timetable saved to your VITSY account.</p>
            <Link className="dash-button" to="/dashboard/academics?view=timetable"><CalendarDays aria-hidden="true" /> View timetable</Link>
          </div>
        )}
      </div>
    </details>
  );
}
