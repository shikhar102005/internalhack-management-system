import { describe, expect, it } from 'vitest';
import { decryptVtopSecret, encryptVtopSecret } from '../../src/modules/integration/vtop-crypto.js';
import { parseVtopEventsHtml } from '../../src/modules/integration/vtop-events-parser.js';

describe('VTOP Crypto & Events Parser', () => {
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
});
