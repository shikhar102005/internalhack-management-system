import { describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright-core';
import { env } from '../../src/config/env.js';
import { assertVtopEncryptionReady, decryptVtopSecret, encryptVtopSecret } from '../../src/modules/integration/vtop-crypto.js';
import { parseVtopEventsHtml } from '../../src/modules/integration/vtop-events-parser.js';
import { captureVtopTimetable, readVtopEventPage } from '../../src/modules/integration/vtop-portal-pages.mjs';

describe('VTOP Crypto & Events Parser', () => {
  it('reports unavailable VTOP encryption as an explicit production service failure', () => {
    const original = { ...env };
    try {
      env.NODE_ENV = 'production';
      env.VTOP_CREDENTIALS_SECRET = undefined;
      env.SUPABASE_JWT_SECRET = '';
      expect(assertVtopEncryptionReady).toThrow(expect.objectContaining({ statusCode: 503 }));
    } finally {
      Object.assign(env, original);
    }
  });
  it('encrypts and decrypts VTOP credentials with AES-256-GCM and rejects tampering', () => {
    const secret = 'my-super-secret-vtop-pass!';
    const encrypted = encryptVtopSecret(secret, 'test-master-secret');
    expect(encrypted.split(':')).toHaveLength(3);
    expect(encrypted).not.toContain(secret);
    expect(decryptVtopSecret(encrypted, 'test-master-secret')).toBe(secret);

    const tampered = `${encrypted.slice(0, -2)}AA`;
    expect(() => decryptVtopSecret(tampered, 'test-master-secret')).toThrow();
  });

  it('parses VTOP event registration table HTML with action forms and seat counts', () => {
    const html = `
      <table>
        <tr><th>Sl.No</th><th>Event Name</th><th>Club</th><th>Venue</th><th>Date</th><th>Seats</th><th>Action</th></tr>
        <tr data-event-id="EVT-901">
          <td>1</td>
          <td>DevJams 2026 Hackathon</td>
          <td>IEEE Computer Society</td>
          <td>Anna Auditorium</td>
          <td>14-Nov-2026</td>
          <td>45/200</td>
          <td>
            <form action="/vtop/events/student/register">
              <input type="hidden" name="eventId" value="EVT-901" />
              <input type="hidden" name="_csrf" value="tok-123" />
              <button type="submit">Register</button>
            </form>
          </td>
        </tr>
      </table>
    `;

    const events = parseVtopEventsHtml(html, 'VTOP', 'https://vtop.vit.ac.in');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      externalEventId: 'vtop-EVT-901',
      externalSource: 'VTOP',
      title: 'DevJams 2026 Hackathon',
      venue: 'Anna Auditorium',
      clubName: 'IEEE Computer Society',
      registeredCount: 45,
      capacity: 200,
      registrationUrl: 'https://vtop.vit.ac.in/vtop/events/student/register',
      vtopActionPayload: {
        actionUrl: 'https://vtop.vit.ac.in/vtop/events/student/register',
        method: 'POST',
        params: { eventId: 'EVT-901', _csrf: 'tok-123' },
      },
    });
  });

  it('parses events.vit.ac.in Bootstrap card listings', () => {
    const html = `
      <div class="card" data-event-id="42">
        <div class="card-body">
          <h4 class="card-title">Riviera Pro-Show Night</h4>
          <p class="card-text">Annual cultural flagship concert.</p>
          <span class="venue">Outdoor Stadium</span>
          <time class="date">2026-12-20</time>
          <a href="/Events/register/42">Register Now</a>
        </div>
      </div>
    `;

    const events = parseVtopEventsHtml(html, 'VIT_EVENTS', 'https://events.vit.ac.in');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      externalEventId: 'vit_events-42',
      externalSource: 'VIT_EVENTS',
      title: 'Riviera Pro-Show Night',
      venue: 'Outdoor Stadium',
      registrationUrl: 'https://events.vit.ac.in/Events/register/42',
    });
  });

  it('skips loading #timeTableStyle when #semesterSubId matches the user’s cached semester timetable', async () => {
    const selectOption = vi.fn(async () => []);
    const tableWaitFor = vi.fn(async () => undefined);
    const pageEvaluate = vi.fn(async () => ({
      source: 'VTOP',
      version: 1,
      semester: 'Fall Semester 2026-27',
      semesterId: 'VL20262701',
      capturedAt: '2026-12-10T05:00:00Z',
      slots: [],
    }));
    const semesterLocator = {
      waitFor: vi.fn(async () => undefined),
      evaluate: vi.fn(async () => ({ value: 'VL20262705', label: 'Winter Semester 2026-27' })),
      selectOption,
    };
    const mockPage = {
      url: () => 'https://vtop.vit.ac.in/vtop/content',
      locator: (selector: string) => {
        if (selector === '.hmenuItem') {
          return {
            filter: () => ({
              getAttribute: vi.fn(async () => 'true'),
              click: vi.fn(async () => undefined),
            }),
          };
        }
        if (selector === '#MG0001 a') {
          return { filter: () => ({ filter: () => ({ first: () => ({ click: vi.fn(async () => undefined) }) }) }) };
        }
        if (selector === '#semesterSubId') return semesterLocator;
        if (selector === '#timeTableStyle') return { waitFor: tableWaitFor };
        throw new Error(`Unexpected selector: ${selector}`);
      },
      evaluate: pageEvaluate,
    } as unknown as Page;

    const cached = {
      source: 'VTOP' as const,
      version: 1,
      semester: 'Winter Semester 2026-27',
      semesterId: 'VL20262705',
      capturedAt: '2026-12-09T08:00:00Z',
      slots: [{
        courseCode: 'BCSE302L', courseTitle: 'Database Systems', slotCode: 'A1',
        dayOfWeek: 1, startTime: '08:00', endTime: '08:50', roomCode: 'PRP354', classType: 'TH',
      }],
    };

    const cachedResult = await captureVtopTimetable(mockPage, cached);
    expect(cachedResult).toEqual({ snapshot: cached, skipped: true });
    expect(selectOption).not.toHaveBeenCalled();
    expect(tableWaitFor).not.toHaveBeenCalled();
    expect(pageEvaluate).not.toHaveBeenCalled();

    // When VTOP advances to a new semester in #semesterSubId, it syncs once for that semester.
    semesterLocator.evaluate.mockResolvedValueOnce({ value: 'VL20262701', label: 'Fall Semester 2026-27' });
    const nextSemesterResult = await captureVtopTimetable(mockPage, cached);
    expect(nextSemesterResult.skipped).toBe(false);
    expect(nextSemesterResult.snapshot).toMatchObject({ semesterId: 'VL20262701', semester: 'Fall Semester 2026-27' });
    expect(selectOption).toHaveBeenCalledWith('VL20262701');
    expect(tableWaitFor).toHaveBeenCalledTimes(1);
    expect(pageEvaluate).toHaveBeenCalledTimes(1);
  });

  it('filters out Limit Exceeded and Closed events when reading #dataTable1', () => {
    const headers = ['Association', 'Event Title', 'Description', 'Event Date', 'Event Time', 'Registration Date', 'Venue', 'Register'];
    const makeRow = (cells: Array<{ text: string; modalId?: string; buttons?: string[] }>) => ({
      cells: cells.map(({ text, modalId }) => ({
        innerText: text,
        querySelector: (selector: string) =>
          selector.includes('button[data-toggle="modal"]') && modalId
            ? { getAttribute: (attr: string) => attr === 'data-target' ? `#${modalId}` : null }
            : null,
      })),
      querySelectorAll: () =>
        cells.flatMap((c) => (c.buttons ?? []).map((b) => ({ textContent: b }))),
    });

    vi.stubGlobal('document', {
      querySelector: (selector: string) => selector === '#dataTable1' ? {
        tHead: { rows: [{ cells: headers.map((h) => ({ innerText: h })) }] },
        tBodies: [{
          rows: [
            makeRow([
              { text: 'IEEE-SPS' }, { text: 'Full Event' }, { text: '', modalId: 'SWF202602401' },
              { text: '23-Dec-2026' }, { text: '09:00 AM' }, { text: '2026-12-23' }, { text: 'ONLINE' },
              { text: 'Limit Exceeded' },
            ]),
            makeRow([
              { text: 'CSI' }, { text: 'Closed Event' }, { text: '', modalId: 'SWF202602402' },
              { text: '15-Dec-2026' }, { text: '05:00 PM' }, { text: '2026-12-15' }, { text: 'MB 210' },
              { text: 'Closed' },
            ]),
            makeRow([
              { text: 'CODECHEF' }, { text: 'Open Event' }, { text: '', modalId: 'SWF202602409' },
              { text: '16-Dec-2026' }, { text: '11:00 AM' }, { text: '2026-12-16' }, { text: 'ONLINE' },
              { text: 'Register', buttons: ['Register'] },
            ]),
          ],
        }],
      } : null,
    });

    try {
      const events = readVtopEventPage();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ id: 'SWF202602409', title: 'Open Event', registered: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
